// SPDX-License-Identifier: AGPL-3.0-only

import type { Entry, ParseWarning, ParseResult } from './parsers/types.js';
import { parseRequirements } from './parsers/requirements.js';
import { parsePackageJson } from './parsers/package-json.js';
import type { CoreDeps, FetchFn, RegistryData } from './sources/types.js';
import { makeLimitedFetch } from './sources/concurrency.js';
import { makeFixtureFetch } from './sources/fixture-fetch.js';
import { fetchPypiDataDetailed } from './sources/pypi.js';
import { fetchNpmDataDetailed } from './sources/npm.js';
import { fetchOsvDataDetailed } from './sources/osv.js';
import type { OsvLookupResult } from './sources/osv.js';
import type { EvidenceItem, ScoredPackage, Successor } from './scoring/scorer.js';
import { scorePackage } from './scoring/scorer.js';
import { loadSuccessors } from './successors/lookup.js';
import { validateAuditResult } from './validate.js';

export interface AuditSummary {
  alive: number;
  adrift: number;
  wreck: number;
  unknown: number;
  contaminated: number;
}

export interface AuditResult {
  summary: AuditSummary;
  packages: ScoredPackage[];
  warnings: string[];
}

/** Maximum number of packages processed per manifest (Req 7.8). */
const MAX_PACKAGES = 150;

/** Per-request timeout, applied in the fetch wrapper (design: Req 7.3). */
const REQUEST_TIMEOUT_MS = 10_000;

/** The manifest kinds accepted by `audit()`. */
export type ManifestKind = 'requirements.txt' | 'package.json';

/** Everything one registry lookup produced: data plus its evidence trail. */
interface RegistryLookup {
  data: RegistryData | null;
  evidence: EvidenceItem[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function registryUrl(entry: Entry): string {
  return entry.ecosystem === 'pypi'
    ? `https://pypi.org/pypi/${entry.name}/json`
    : `https://registry.npmjs.org/${entry.name}`;
}

/** Format a parse warning as a single message string, reason included. */
function formatParseWarning(w: ParseWarning): string {
  const where = w.lineNumber > 0 ? `line ${w.lineNumber}: ` : '';
  const content = w.line.length > 0 ? ` — "${w.line}"` : '';
  return `${where}${w.reason}${content}`;
}

/**
 * Extract the OSV evidence items that concern a single entry.
 *
 * Batch-failure items (no package named in the fact) apply to every pinned
 * package, since the whole batch went dark. Per-package items are matched
 * on the package name with lookaround boundaries so `flask` does not match
 * `flask-login`.
 */
function osvEvidenceFor(entry: Entry, osv: OsvLookupResult): EvidenceItem[] {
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
async function lookupRegistry(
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

// ---------------------------------------------------------------------------
// Audit function (Req 8.1–8.2, 8.6, 7.1–7.8)
// ---------------------------------------------------------------------------

/**
 * Audit a manifest: parse it, fetch registry and OSV data for every direct
 * dependency (at most 6 concurrent requests), score each package, and return
 * a structured result with summary counts, scored packages, and warnings.
 */
export async function audit(
  manifestText: string,
  kind: ManifestKind,
  deps: CoreDeps
): Promise<AuditResult> {
  if (kind !== 'requirements.txt' && kind !== 'package.json') {
    throw new Error(`Unknown manifest kind: ${String(kind)}`);
  }

  // --- Parse ---------------------------------------------------------------
  const parsed: ParseResult =
    kind === 'requirements.txt'
      ? parseRequirements(manifestText)
      : parsePackageJson(manifestText);

  const emptySummary: AuditSummary = {
    alive: 0,
    adrift: 0,
    wreck: 0,
    unknown: 0,
    contaminated: 0,
  };

  // A truly empty manifest (or one containing nothing recognisable and no
  // warnings, e.g. comments only): empty packages, empty warnings (Req 8.6).
  // An unparseable package.json yields zero entries but one warning and
  // therefore falls through to the normal flow below.
  if (parsed.entries.length === 0 && parsed.warnings.length === 0) {
    const empty: AuditResult = {
      summary: emptySummary,
      packages: [],
      warnings: [],
    };
    await validateAuditResult(empty);
    return empty;
  }

  const warnings: string[] = parsed.warnings.map(formatParseWarning);

  // --- 150-package cap (Req 7.8) --------------------------------------------
  let entries: Entry[] = parsed.entries;
  if (entries.length > MAX_PACKAGES) {
    const omitted = entries.length - MAX_PACKAGES;
    entries = entries.slice(0, MAX_PACKAGES);
    warnings.push(`Omitted ${omitted} packages (limit ${MAX_PACKAGES})`);
  }

  // --- Fetch wiring: fixture override, per-request timeout, 6-slot limiter -
  const timedFetch: FetchFn = (url, init) =>
    deps.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  const baseFetch: FetchFn = deps.fixtureMode
    ? makeFixtureFetch()
    : timedFetch;
  const clientDeps: CoreDeps = { ...deps, fetch: makeLimitedFetch(baseFetch) };

  // --- Fetch all data concurrently (the limiter caps real concurrency) ------
  const [successors, osv, ...lookups] = await Promise.all([
    loadSuccessors(deps.successors) as Promise<Map<string, Successor>>,
    fetchOsvDataDetailed(entries, clientDeps),
    ...entries.map((entry) => lookupRegistry(entry, clientDeps)),
  ]);

  // --- Score ----------------------------------------------------------------
  const packages: ScoredPackage[] = entries.map((entry, i) => {
    const lookup: RegistryLookup = lookups[i];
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

    // Client evidence (registry lookup + OSV) must reach the scored package,
    // ahead of the scorer's own summary items.
    scored.evidence = [
      ...lookup.evidence,
      ...osvEvidenceFor(entry, osv),
      ...scored.evidence,
    ];
    return scored;
  });

  // --- Summary ---------------------------------------------------------------
  const summary: AuditSummary = { ...emptySummary };
  for (const pkg of packages) {
    summary[pkg.state] += 1;
    if (pkg.contaminated) summary.contaminated += 1;
  }

  const result: AuditResult = { summary, packages, warnings };
  await validateAuditResult(result);
  return result;
}
