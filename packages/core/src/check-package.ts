// SPDX-License-Identifier: AGPL-3.0-only

import type { Ecosystem, Entry } from './parsers/types.js';
import type { CoreDeps } from './sources/types.js';
import { fetchOsvDataDetailed } from './sources/osv.js';
import type { EvidenceItem, State, Successor } from './scoring/scorer.js';
import { loadSuccessors } from './successors/lookup.js';
import {
  makeClientDeps,
  lookupRegistry,
  registryUrl,
  scoreEntry,
} from './registry-lookup.js';

export interface CheckPackageResult {
  entry: Entry;
  state: State;
  contaminated: boolean;
  ringCount: 0 | 1 | 2 | 3;
  evidence: EvidenceItem[];
  epitaph: string;
  successor?: Successor;
}

/**
 * Check one package: the same registry lookup, OSV lookup and scoring that
 * `audit()` runs for a manifest entry, on a synthetic one-entry manifest.
 *
 * OSV is queried only when `version` is given. Never rejects for a registry
 * failure: the result has state `unknown` and an evidence item whose fact
 * names the failed URL.
 */
export async function checkPackage(
  ecosystem: Ecosystem,
  name: string,
  version: string | undefined,
  deps: CoreDeps
): Promise<CheckPackageResult> {
  const entry: Entry = { name, ecosystem };
  if (version !== undefined) entry.pinnedVersion = version;

  const clientDeps = makeClientDeps(deps);

  const [successors, osv, lookup] = await Promise.all([
    loadSuccessors(deps.successors) as Promise<Map<string, Successor>>,
    fetchOsvDataDetailed([entry], clientDeps),
    lookupRegistry(entry, clientDeps),
  ]);

  const scored = scoreEntry(entry, lookup, osv, successors, clientDeps);

  // Guarantee that an unknown result names the failed URL in a fact.
  if (scored.state === 'unknown') {
    const url = registryUrl(entry);
    if (!scored.evidence.some((e) => e.fact.includes(url))) {
      scored.evidence.push({
        fact: `Registry lookup failed for ${url}`,
        source_url: url,
        observed_at: new Date(clientDeps.clock.now()).toISOString(),
      });
    }
  }

  const result: CheckPackageResult = {
    entry: scored.entry,
    state: scored.state,
    contaminated: scored.contaminated,
    ringCount: scored.ringCount,
    evidence: scored.evidence,
    epitaph: scored.epitaph,
  };
  if (scored.successor) result.successor = scored.successor;
  return result;
}
