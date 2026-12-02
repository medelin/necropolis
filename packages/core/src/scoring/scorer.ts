// SPDX-License-Identifier: AGPL-3.0-only

import type { Entry } from '../parsers/types.js';
import type { Clock, RegistryData } from '../sources/types.js';
import { config } from '../config.js';
import { renderEpitaph } from './epitaph.js';

export type State = 'alive' | 'adrift' | 'wreck' | 'unknown';

export interface EvidenceItem {
  fact: string;
  source_url: string;
  observed_at: string; // ISO 8601
}

export interface Successor {
  name: string;
  source_url: string;
}

export interface ScoredPackage {
  entry: Entry;
  state: State;
  contaminated: boolean;
  ringCount: 0 | 1 | 2 | 3;
  /** Number of advisories for the pinned version (0 when there is no pinned version). */
  advisoryCount: number;
  evidence: EvidenceItem[];
  epitaph: string;
  successor?: Successor;
  /** ISO 8601 timestamp of the latest known release, when the registry answered. */
  lastPublishedAt?: string;
  /** Which explicit registry signal (or age presumption) made this package a wreck. */
  wreckReason?: 'deprecated' | 'yanked' | 'inactive' | 'presumed';
  /** Deprecation message or yank reason text, when the registry supplied one. */
  signalDetail?: string;
}

/**
 * Calendar-aware full-month difference between two dates.
 *
 * Convention: a month has elapsed only when the same day-of-month (or later)
 * is reached. 15 March 2023 -> 15 March 2025 is exactly 24 months;
 * 15 March 2023 -> 14 March 2025 is 23 months; 31 Jan 2023 -> 3 Mar 2023
 * counts 1 month (day 31 not reached in February, so the second month only
 * elapses on 31 March or, practically, when the target day-of-month is
 * at least the source day-of-month).
 *
 * Boundary semantics used by the scorer:
 *   age <= ADRIFT_MONTHS  -> alive  (exactly 24 months to the day is alive)
 *   age <= WRECK_MONTHS   -> adrift (exactly 48 months is still adrift)
 *   age >  WRECK_MONTHS   -> presumed wreck
 */
function monthsBetween(fromMs: number, toMs: number): number {
  const from = new Date(fromMs);
  const to = new Date(toMs);
  let months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12
    + (to.getUTCMonth() - from.getUTCMonth());
  if (to.getUTCDate() < from.getUTCDate()) {
    months -= 1;
  }
  return Math.max(months, 0);
}

function registryUrl(entry: Entry): string {
  return entry.ecosystem === 'pypi'
    ? `https://pypi.org/pypi/${entry.name}/json`
    : `https://registry.npmjs.org/${entry.name}`;
}

const OSV_QUERY_URL = 'https://api.osv.dev/v1/querybatch';

function ringCountFor(advisoryCount: number): 0 | 1 | 2 | 3 {
  if (advisoryCount >= 6) return 3;
  if (advisoryCount >= 3) return 2;
  if (advisoryCount >= 1) return 1;
  return 0;
}

/**
 * Score a single dependency against its registry data and OSV advisories.
 *
 * Decision table (first match wins):
 *  1. registry === null                      -> unknown
 *  2. explicit signal (deprecated / yanked /
 *     inactive)                               -> wreck (with reason)
 *  3. age <= ADRIFT_MONTHS                    -> alive
 *  4. age <= WRECK_MONTHS                     -> adrift
 *  5. otherwise                               -> wreck, presumed
 */
export function scorePackage(
  entry: Entry,
  registry: RegistryData | null,
  advisoryIds: string[],
  clock: Clock,
  successors: Map<string, Successor>,
): ScoredPackage {
  const observedAt = new Date(clock.now()).toISOString();
  const evidence: EvidenceItem[] = [];
  const successor = successors.get(entry.name);

  // --- Contamination (OSV advisories for the pinned version) -------------
  // OSV is only queried for exact pins; force clean when there is no pin.
  const hasPin = entry.pinnedVersion !== undefined;
  const advisories = hasPin ? advisoryIds : [];
  const contaminated = advisories.length > 0;
  const ringCount = ringCountFor(advisories.length);

  if (registry === null) {
    // 1. No signal from the registry.
    evidence.push({
      fact: `Registry ${entry.ecosystem} returned no data or 404 for "${entry.name}".`,
      source_url: registryUrl(entry),
      observed_at: observedAt,
    });
    const unknownPkg: ScoredPackage = {
      entry,
      state: 'unknown',
      contaminated: false,
      ringCount: 0,
      advisoryCount: 0,
      evidence,
      epitaph: '',
    };
    unknownPkg.epitaph = renderEpitaph(unknownPkg);
    if (successor) unknownPkg.successor = successor;
    return unknownPkg;
  }

  // --- Explicit registry signals ------------------------------------------
  let wreckReason: ScoredPackage['wreckReason'];
  let signalDetail: string | undefined;
  let explicitSignal = false;

  const deprecatedMsg = registry.deprecatedPinned ?? registry.deprecated;
  if (registry.deprecated || registry.deprecatedPinned) {
    explicitSignal = true;
    wreckReason = 'deprecated';
    signalDetail = deprecatedMsg;
  } else if (registry.pinnedYanked) {
    explicitSignal = true;
    wreckReason = 'yanked';
    signalDetail = registry.yankReason;
  } else if (registry.isInactive) {
    explicitSignal = true;
    wreckReason = 'inactive';
  }

  const publishedMs = Date.parse(registry.latestPublishedAt);
  const ageMonths = Number.isNaN(publishedMs)
    ? Number.POSITIVE_INFINITY
    : monthsBetween(publishedMs, clock.now());

  // --- State decision -----------------------------------------------------
  let state: State;
  if (explicitSignal) {
    state = 'wreck';
  } else if (ageMonths <= config.ADRIFT_MONTHS) {
    state = 'alive';
  } else if (ageMonths <= config.WRECK_MONTHS) {
    state = 'adrift';
  } else {
    state = 'wreck';
    wreckReason = 'presumed';
  }

  // --- Evidence ------------------------------------------------------------
  // The release date can be unknown (e.g. npm deprecated latest without the
  // full packument); never print an empty date in a fact.
  const hasPublishedAt = registry.latestPublishedAt.trim() !== '';
  const publishedClause = hasPublishedAt ? `, published ${registry.latestPublishedAt}` : '';
  evidence.push({
    fact: `Registry ${entry.ecosystem}: latest release of "${entry.name}" is ${registry.latestVersion}${publishedClause}.`,
    source_url: registryUrl(entry),
    observed_at: observedAt,
  });

  if (explicitSignal) {
    const signals: string[] = [];
    if (wreckReason === 'deprecated') {
      signals.push(`npm deprecation signal${signalDetail ? `: ${signalDetail}` : ''}`);
    } else if (wreckReason === 'yanked') {
      signals.push(`PyPI yanked signal for pinned ${entry.pinnedVersion ?? 'version'}${signalDetail ? `: ${signalDetail}` : ''}`);
    } else if (wreckReason === 'inactive') {
      signals.push('PyPI classifier "Development Status :: 7 - Inactive"');
    }
    evidence.push({
      fact: `Explicit registry signal: ${signals.join('; ')}.`,
      source_url: registryUrl(entry),
      observed_at: observedAt,
    });
  } else if (!Number.isNaN(publishedMs)) {
    evidence.push({
      fact: `Last release ${registry.latestPublishedAt}; ${ageMonths} months of silence as of ${observedAt} (thresholds: ${config.ADRIFT_MONTHS} adrift / ${config.WRECK_MONTHS} wreck).`,
      source_url: registryUrl(entry),
      observed_at: observedAt,
    });
  } else {
    evidence.push({
      fact: `Registry returned ${hasPublishedAt ? `an unparsable release date "${registry.latestPublishedAt}"` : 'no release date'}; package treated as silent beyond ${config.WRECK_MONTHS} months.`,
      source_url: registryUrl(entry),
      observed_at: observedAt,
    });
  }

  if (registry.repositoryUrl) {
    evidence.push({
      fact: `Repository URL: ${registry.repositoryUrl}.`,
      source_url: registry.repositoryUrl,
      observed_at: observedAt,
    });
  }

  if (hasPin) {
    if (advisories.length === 0) {
      evidence.push({
        fact: `OSV.dev reports no known advisories for ${entry.name} ${entry.pinnedVersion}.`,
        source_url: OSV_QUERY_URL,
        observed_at: observedAt,
      });
    } else {
      evidence.push({
        fact: `OSV.dev reports ${advisories.length} advisories for ${entry.name} ${entry.pinnedVersion}: ${advisories.join(', ')}.`,
        source_url: OSV_QUERY_URL,
        observed_at: observedAt,
      });
    }
  }

  // --- Assemble ------------------------------------------------------------
  const scored: ScoredPackage = {
    entry,
    state,
    contaminated,
    ringCount,
    advisoryCount: advisories.length,
    evidence,
    lastPublishedAt: registry.latestPublishedAt,
    epitaph: '',
  };

  if (state === 'wreck' && wreckReason) scored.wreckReason = wreckReason;
  if (state === 'wreck' && signalDetail) scored.signalDetail = signalDetail;
  if (successor) scored.successor = successor;

  scored.epitaph = renderEpitaph(scored);
  return scored;
}
