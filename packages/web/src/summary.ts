// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult } from '@necropolis/core';
import { announce } from './a11y';
import type { BandModel } from './scene/layout';

type Summary = AuditResult['summary'];

function count(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** Number of packages the summary covers: one per state. */
export function totalPackages(s: Summary): number {
  return s.alive + s.adrift + s.wreck + s.unknown;
}

/**
 * Text summary built only from `AuditResult.summary`, e.g.
 * "15 packages: 9 in formation, 3 adrift, 3 wrecks, 2 contaminated".
 * A part "N no signal" is appended when packages came back unknown, so the parts add up to the total.
 */
export function summaryText(s: Summary): string {
  const parts = [`${s.alive} in formation`, `${s.adrift} adrift`, count(s.wreck, 'wreck', 'wrecks'), `${s.contaminated} contaminated`];
  if (s.unknown > 0) parts.push(`${s.unknown} no signal`);
  return `${count(totalPackages(s), 'package', 'packages')}: ${parts.join(', ')}`;
}

/** Counter shown in the scene for a band; the scene reads it from the same summary as the text. */
export function bandCounter(s: Summary, band: BandModel['id']): number {
  switch (band) {
    case 'formation':
      return s.alive;
    case 'adrift':
      return s.adrift;
    case 'graveyard':
      return s.wreck;
    default:
      return s.unknown;
  }
}

/**
 * The text summary region above the scene. Its text is replaced after each scan; being an `aria-live`
 * region, assistive technology announces the change. Text is set through `textContent` only.
 */
export function createSummaryRegion(doc: Document = document): { element: HTMLElement; update(result: AuditResult): void } {
  const element = doc.createElement('p');
  element.id = 'summary';
  element.setAttribute('role', 'status');
  element.setAttribute('aria-live', 'polite');
  element.setAttribute('aria-atomic', 'true');
  return {
    element,
    update(result) {
      announce(element, summaryText(result.summary));
    },
  };
}
