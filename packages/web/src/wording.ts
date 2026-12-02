// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Wording rules (evidence, not verdicts). Pure functions over `ScoredPackage`.
 *
 * Age alone never produces "dead". The thresholds (24 / 48 months) are applied
 * by the core scorer through `config`; here the state and `wreckReason` it
 * produced decide the phrase, so no month limit is repeated in this file.
 * `explicitSignalPhrase` is the only function that may name a registry signal.
 */

import { config } from '@necropolis/core';
import type { ScoredPackage } from '@necropolis/core';

/** Longest name shown in full; longer names are cut and end with an ellipsis. */
export const MAX_DISPLAY_NAME = 16;

const MONTH_NAMES = [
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

/** Threshold values this module's phrases depend on, read from core only. */
export function thresholds(): { adriftMonths: number; wreckMonths: number } {
  return { adriftMonths: config.ADRIFT_MONTHS, wreckMonths: config.WRECK_MONTHS };
}

function parseDate(iso: string | undefined): Date | undefined {
  if (iso === undefined) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Four-digit UTC year of the last release, if known. */
export function releaseYear(pkg: ScoredPackage): string | undefined {
  const d = parseDate(pkg.lastPublishedAt);
  return d === undefined ? undefined : String(d.getUTCFullYear());
}

/** Full UTC date of the last release, e.g. "2 June 2015", if known. */
export function releaseDate(pkg: ScoredPackage): string | undefined {
  const d = parseDate(pkg.lastPublishedAt);
  if (d === undefined) return undefined;
  return `${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** True when a wreck is confirmed by an explicit registry signal. */
export function hasExplicitSignal(pkg: ScoredPackage): boolean {
  return (
    pkg.state === 'wreck' &&
    (pkg.wreckReason === 'deprecated' ||
      pkg.wreckReason === 'yanked' ||
      pkg.wreckReason === 'inactive')
  );
}

/** True when a wreck is only presumed from age. */
export function isPresumed(pkg: ScoredPackage): boolean {
  return pkg.state === 'wreck' && !hasExplicitSignal(pkg);
}

/** Short state label: "alive", "adrift", "wreck" or "no signal". */
export function stateLabel(pkg: ScoredPackage): string {
  switch (pkg.state) {
    case 'alive':
      return 'alive';
    case 'adrift':
      return 'adrift';
    case 'wreck':
      return 'wreck';
    default:
      return 'no signal';
  }
}

/**
 * Names the explicit registry signal behind a wreck, or undefined.
 * This is the only place "dead" may be used, and only for such a package.
 */
export function explicitSignalPhrase(pkg: ScoredPackage): string | undefined {
  if (!hasExplicitSignal(pkg)) return undefined;
  switch (pkg.wreckReason) {
    case 'deprecated':
      return 'deprecated by its maintainers';
    case 'yanked':
      return 'yanked from the registry';
    default:
      return 'marked Inactive in the registry';
  }
}

/**
 * Release wording:
 * - alive: "last release 2024"
 * - adrift: "silent since 2021"
 * - wreck with explicit signal: "last release 2015"
 * - wreck presumed from age: "presumed lost"
 * - unknown (or no usable date): "no signal"
 */
export function releasePhrase(pkg: ScoredPackage): string {
  if (pkg.state === 'unknown') return 'no signal';
  if (isPresumed(pkg)) return 'presumed lost';
  const year = releaseYear(pkg);
  if (year === undefined) return 'no signal';
  return pkg.state === 'adrift' ? `silent since ${year}` : `last release ${year}`;
}

/** Singular or plural by count: `plural(1, 'advisory', 'advisories')` is "1 advisory". */
export function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** Badge wording for a count: "1 advisory", "2 advisories", "0 advisories". */
export function advisoryCountPhrase(count: number): string {
  return plural(count, 'advisory', 'advisories');
}

/** "no advisories", "1 advisory", "3 advisories". */
export function advisoryPhrase(pkg: ScoredPackage): string {
  const n = pkg.advisoryCount;
  if (n <= 0) return 'no advisories';
  return advisoryCountPhrase(n);
}

/**
 * Screen-reader description, e.g.
 * "nose, wreck, last release 2 June 2015, no advisories".
 * Uses the full date where the release phrase would give a year.
 */
export function describe(pkg: ScoredPackage): string {
  const parts: string[] = [pkg.entry.name, stateLabel(pkg)];
  const phrase = releasePhrase(pkg);
  const date = releaseDate(pkg);
  if (date !== undefined && phrase.endsWith(releaseYear(pkg) ?? '\0')) {
    parts.push(phrase.replace(/\d{4}$/, date));
  } else {
    parts.push(phrase);
  }
  parts.push(advisoryPhrase(pkg));
  return parts.join(', ');
}

/**
 * Name for on-scene labels: cut above `max` characters (16 by default, fewer when the slot is
 * narrow, see `labelChars` in the layout), ending with an ellipsis. The result never exceeds `max`
 * characters. The full name stays in the tooltip, the accessible description and the table.
 */
export function displayName(name: string, max: number = MAX_DISPLAY_NAME): string {
  const limit = Math.max(1, Math.min(MAX_DISPLAY_NAME, Math.floor(max)));
  const chars = Array.from(name);
  if (chars.length <= limit) return name;
  return chars.slice(0, limit - 1).join('') + '\u2026';
}
