// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import type { AuditResult } from '@necropolis/core';
import { mountApp } from './app';
import { createSummaryRegion, summaryText } from './summary';

const summary = (alive: number, adrift: number, wreck: number, unknown: number, contaminated: number): AuditResult['summary'] => ({
  alive,
  adrift,
  wreck,
  unknown,
  contaminated,
});
const result = (s: AuditResult['summary']): AuditResult => ({ summary: s, packages: [], warnings: [] });

describe('summaryText', () => {
  it('reads as the design example', () => {
    expect(summaryText(summary(9, 3, 3, 0, 2))).toBe('15 packages: 9 in formation, 3 adrift, 3 wrecks, 2 contaminated');
  });
  it('adds no-signal packages and uses singular forms', () => {
    expect(summaryText(summary(0, 0, 1, 1, 0))).toBe('2 packages: 0 in formation, 0 adrift, 1 wreck, 0 contaminated, 1 no signal');
    expect(summaryText(summary(1, 0, 0, 0, 0))).toBe('1 package: 1 in formation, 0 adrift, 0 wrecks, 0 contaminated');
  });
  it('reads correctly for zero packages', () => {
    expect(summaryText(summary(0, 0, 0, 0, 0))).toBe('0 packages: 0 in formation, 0 adrift, 0 wrecks, 0 contaminated');
  });
});

describe('summary region', () => {
  it('is a polite live region updated by text only', () => {
    const r = createSummaryRegion();
    expect(r.element.getAttribute('aria-live')).toBe('polite');
    r.update(result(summary(2, 0, 0, 0, 0)));
    expect(r.element.textContent).toContain('2 packages');
    r.update(result(summary(1, 0, 0, 0, 0)));
    expect(r.element.textContent).toContain('1 package:');
  });

  it('is updated after each scan of the app', async () => {
    window.location.hash = '';
    document.body.replaceChildren();
    const root = document.createElement('main');
    document.body.appendChild(root);
    let next = result(summary(0, 0, 0, 0, 0));
    const app = mountApp(root, { sample: async () => next });
    const live = root.querySelector('#summary')!;
    expect(live.textContent).toBe('');
    for (const s of [summary(0, 0, 0, 0, 0), summary(0, 0, 0, 0, 0)]) next = result(s);
    (root.querySelector('#try-sample') as HTMLElement).click();
    await app.whenIdle();
    expect(live.textContent).toBe('0 packages: 0 in formation, 0 adrift, 0 wrecks, 0 contaminated');
  });
});
