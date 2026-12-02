// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Internal helpers shared by `audit()` and `checkPackage()`, so both run one
 * code path for the per-package registry lookup and scoring. Not exported
 * from the package entry point.
 */

import type { Entry } from './parsers/types.js';
import type { CoreDeps, FetchFn, RegistryData } from './sources/types.js';
import { makeLimitedFetch } from './sources/concurrency.js';
import { makeFixtureFetch } from './sources/fixture-fetch.js';
import { fetchPypiDataDetailed } from './sources/pypi.js';
import { fetchNpmDataDetailed } from './sources/npm.js';
import type { OsvLookupResult } from './sources/osv.js';
import type { EvidenceItem, ScoredPackage, Successor } from './scoring/scorer.js';
import { scorePackage } from './scoring/scorer.js';

/** Per-request timeout, applied in the fetch wrapper (design: Req 7.3). */
const REQUEST_TIMEOUT_MS = 10_000;

/** Everything one registry lookup produced: data plus its evidence trail. */
export interface RegistryLookup {
  data: RegistryData | null;
  evidence: EvidenceItem[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function registryUrl(entry: Entry): string {
  return entry.ecosystem === 'pypi'
    ? `https://pypi.org/pypi/${entry.name}/json`
    : `https://registry.npmjs.org/${entry.name}`;
}

/**
 * Build the deps the source clients use: fixture override, per-request
 * timeout and the 6-slot limiter.
 */
export function makeClientDeps(deps: CoreDeps): CoreDeps {
  const timedFetch: FetchFn = (url, init) =>
    deps.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (deps.fixtureMode && !deps.fixtureLoader) {
    throw new Error('fixtureMode requires deps.fixtureLoader (core has no default file loader)');
  }
  const baseFetch: FetchFn =
    deps.fixtureMode && deps.fixtureLoader
      ? makeFixtureFetch(deps.fixtureLoader)
      : timedFetch;
  return { ...deps, fetch: makeLimitedFetch(baseFetch) };
}

/**
 * Extract the OSV evidence items that concern a single entry.
 *
 * Batch-failure items (no package named in the fact) apply to every pinned
 * package, since the whole batch went dark. Per-package items are matched
 * on the package name with lookaround boundaries so `flask` does not match
 * `flask-login`.
 */
export function osvEvidenceFor(entry: Entry, osv: OsvLookupResult): EvidenceItem[] {
  const failureRe = /OSV querybatch (request failed|returned HTTP|response could not be parsed)/i;
  const nameRe = new RegExp(
    `(?<![\\w.-])${escapeRegExp(entry.name)}(?![\\w.-])`
  );
  const out: EvidenceItem[] = [];
  for (const item of osv.evidence) {
    if (failureRe.test(item.fact)) {
      if (entry.pinnedVersion !== undefined) out.push(item);
      continue;
    }
    if (nameRe.test(item.fact)) out.push(item);
  }
  return out;
}

/**
 * Run the registry lookup for one entry. Never rejects: the clients catch
 * fetch/parse failures themselves, and anything unexpected is converted to
 * a null lookup with an explanatory evidence item so the rest of the audit
 * is unaffected (Req 7.1).
 */
export async function lookupRegistry(
  entry: Entry,
  deps: CoreDeps
): Promise<RegistryLookup> {
  try {
    return entry.ecosystem === 'pypi'
      ? await fetchPypiDataDetailed(entry.name, entry.pinnedVersion, deps)
      : await fetchNpmDataDetailed(entry.name, entry.pinnedVersion, deps);
  } catch (err) {
    return {
      data: null,
      evidence: [
        {
          fact: `Lookup for ${entry.name} (${entry.ecosystem}) failed unexpectedly: ${
            err instanceof Error ? err.message : String(err)
          }`,
          source_url: registryUrl(entry),
          observed_at: new Date(deps.clock.now()).toISOString(),
        },
      ],
    };
  }
}

/**
 * Score one entry from its registry lookup and the OSV result, and attach
 * the client evidence ahead of the scorer's own summary items.
 */
export function scoreEntry(
  entry: Entry,
  lookup: RegistryLookup,
  osv: OsvLookupResult,
  successors: Map<string, Successor>,
  clientDeps: CoreDeps
): ScoredPackage {
  const key = `${entry.ecosystem}:${entry.name}`;
  const osvIds = osv.advisories.get(key) ?? [];
  const registryIds = lookup.data?.vulnerabilities ?? [];
  const advisoryIds = [...new Set([...osvIds, ...registryIds])];

  const scored = scorePackage(
    entry,
    lookup.data,
    advisoryIds,
    clientDeps.clock,
    successors
  );

  scored.evidence = [
    ...lookup.evidence,
    ...osvEvidenceFor(entry, osv),
    ...scored.evidence,
  ];
  return scored;
}
