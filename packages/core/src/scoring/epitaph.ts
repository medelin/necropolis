// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Deterministic epitaph templates (Requirement 6.9).
 *
 * `renderEpitaph` picks one of seven templates based on the package state
 * and, for wrecks, the explicit registry signal. It never emits the word
 * "dead"; silence is described as "presumed lost" at most.
 */

import type { ScoredPackage } from './scorer.js';

/** Month names used in the "2 June 2015" long-date format. */
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/**
 * Format an ISO 8601 timestamp (or date) as "2 June 2015".
 * Falls back to the raw string when parsing fails.
 */
function formatLongDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Year of the last-known release, e.g. "2015". */
function formatYear(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return String(d.getUTCFullYear());
}

/** Locate an evidence fact by a keyword in its `fact` text. */
function findEvidence(pkg: ScoredPackage, keyword: string): string | undefined {
  const hit = pkg.evidence.find((e) => e.fact.toLowerCase().includes(keyword));
  return hit ? hit.fact : undefined;
}

/**
 * Render the epitaph for a scored package.
 *
 * Wreck sub-cases are chosen from `pkg.wreckReason` when the scorer set it;
 * otherwise the reason is inferred from evidence fact text (the words
 * "deprecated", "yanked", "inactive"). A wreck with no signal and no
 * matching evidence is presumed lost by age.
 */
export function renderEpitaph(pkg: ScoredPackage): string {
  const name = pkg.entry.name;

  let reason = pkg.wreckReason;
  let detail = pkg.signalDetail;
  if (reason === undefined && pkg.state === 'wreck') {
    const deprecated = findEvidence(pkg, 'deprecated');
    const yanked = findEvidence(pkg, 'yanked');
    const inactive = findEvidence(pkg, 'inactive');
    if (deprecated) {
      reason = 'deprecated';
      detail ??= deprecated;
    } else if (yanked) {
      reason = 'yanked';
      detail ??= yanked;
    } else if (inactive) {
      reason = 'inactive';
    }
  }

  let epitaph: string;
  switch (pkg.state) {
    case 'alive':
      epitaph = `${name} sails on. Last transmission: ${formatLongDate(lastPublished(pkg))}.`;
      break;
    case 'adrift':
      epitaph = `Here drifts ${name}. Last transmission: ${formatLongDate(lastPublished(pkg))}.`;
      break;
    case 'wreck':
      switch (reason) {
        case 'deprecated':
          epitaph = `Here lies ${name}. Deprecated: ${detail ?? 'registry deprecation signal'}.`;
          break;
        case 'yanked':
          epitaph = `Here lies ${name}. Yanked from orbit: ${detail ?? 'yanked by the registry'}.`;
          break;
        case 'inactive':
          epitaph = `Here lies ${name}. Registry classified inactive.`;
          break;
        default:
          epitaph = `Wreck of ${name}. Presumed lost. Last signal: ${formatYear(lastPublished(pkg))}.`;
          break;
      }
      break;
    default:
      epitaph = `Ghost: ${name}. No signal from the registry.`;
      break;
  }

  if (pkg.successor) {
    epitaph += ` Survived by ${pkg.successor.name}.`;
  }
  return epitaph;
}

function lastPublished(pkg: ScoredPackage): string {
  return pkg.lastPublishedAt ?? 'unknown date';
}
