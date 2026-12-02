// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { AuditResult, ScoredPackage, State } from '@necropolis/core';
import { mountApp } from './app';
import { objectOrder } from './scene/layout';
import { summaryText } from './summary';

const STATES: State[] = ['alive', 'adrift', 'wreck', 'unknown'];
const BAND_OF: Record<State, string> = { alive: 'formation', adrift: 'adrift', wreck: 'graveyard', unknown: 'nosignal' };

function ringsFor(n: number): 0 | 1 | 2 | 3 {
  return n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : 3;
}

const packageArb = fc.record({
  name: fc.stringMatching(/^[A-Za-z0-9_.-]{1,24}$/),
  state: fc.constantFrom(...STATES),
  advisories: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 12 })),
  ecosystem: fc.constantFrom('pypi' as const, 'npm' as const),
});

/** Arbitrary AuditResult whose summary is consistent with its packages (as core produces it). */
const resultArb: fc.Arbitrary<AuditResult> = fc.array(packageArb, { maxLength: 150 }).map((specs) => {
  const packages: ScoredPackage[] = specs.map((s, i) => ({
    entry: { name: `${s.name}-${i}`, ecosystem: s.ecosystem },
    state: s.state,
    contaminated: s.advisories > 0,
    ringCount: ringsFor(s.advisories),
    advisoryCount: s.advisories,
    evidence: [],
    epitaph: '',
    ...(s.state !== 'unknown' ? { lastPublishedAt: '2021-05-01T00:00:00Z' } : {}),
    ...(s.state === 'wreck' ? { wreckReason: 'deprecated' as const } : {}),
  }));
  const n = (st: State) => packages.filter((p) => p.state === st).length;
  return {
    summary: { alive: n('alive'), adrift: n('adrift'), wreck: n('wreck'), unknown: n('unknown'), contaminated: packages.filter((p) => p.contaminated).length },
    packages,
    warnings: [],
  };
});

type Tuple = [string, string, boolean, number];
const sorted = (t: Tuple[]) => [...t].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

async function render(result: AuditResult): Promise<HTMLElement> {
  window.location.hash = '';
  document.body.replaceChildren();
  const root = document.createElement('main');
  document.body.appendChild(root);
  const app = mountApp(root, { sample: async () => result });
  (root.querySelector('#try-sample') as HTMLElement).click();
  await app.whenIdle();
  return root;
}

function sceneTuples(root: HTMLElement): Tuple[] {
  return [...root.querySelectorAll('svg.scene .scene-object')].map((g) => {
    const badge = g.querySelector('.contamination .badge-count');
    return [g.getAttribute('data-package')!, g.getAttribute('data-state')!, g.querySelector('.contamination') !== null, badge ? Number(badge.textContent) : 0];
  });
}

function tableTuples(root: HTMLElement): Tuple[] {
  return [...root.querySelectorAll('table tbody tr')].map((tr) => {
    const cells = tr.querySelectorAll('td');
    return [tr.querySelector('th')!.textContent!, cells[2].textContent!, tr.getAttribute('data-contaminated') === 'true', Number(cells[5].textContent)];
  });
}

describe('Property 2: scene/table equivalence', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  // **Validates: Requirements 5.6, 5.7, 5.8**
  it('scene and table carry the same packages; counters and summary equal result.summary; row order equals scene order', async () => {
    await fc.assert(
      fc.asyncProperty(resultArb, async (result) => {
        const root = await render(result);

        const expected = sorted(result.packages.map((p) => [p.entry.name, p.state, p.contaminated, p.advisoryCount] as Tuple));
        expect(sorted(sceneTuples(root))).toEqual(expected);
        expect(sorted(tableTuples(root))).toEqual(expected);

        // Band counters and the summary text come from result.summary.
        const counters = Object.fromEntries([...root.querySelectorAll('svg.scene .band-count')].map((t) => [t.getAttribute('data-band'), Number(t.textContent)]));
        expect(counters).toEqual({
          formation: result.summary.alive,
          adrift: result.summary.adrift,
          graveyard: result.summary.wreck,
          nosignal: result.summary.unknown,
        });
        const text = root.querySelector('#summary')!.textContent!;
        expect(text).toBe(summaryText(result.summary));
        const total = result.summary.alive + result.summary.adrift + result.summary.wreck + result.summary.unknown;
        expect(text.startsWith(`${total} package`)).toBe(true);
        expect(Number(/(\d+) contaminated/.exec(text)![1])).toBe(result.summary.contaminated);
        expect(Number(/(\d+) in formation/.exec(text)![1])).toBe(result.summary.alive);
        expect(Number(/(\d+) adrift/.exec(text)![1])).toBe(result.summary.adrift);
        expect(Number(/(\d+) wrecks?/.exec(text)![1])).toBe(result.summary.wreck);
        expect(/no signal/.test(text)).toBe(result.summary.unknown > 0);

        // Row order: table follows the weight order; within each band the scene follows it too.
        const tableNames = tableTuples(root).map((t) => t[0]);
        expect(tableNames).toEqual(objectOrder(result.packages).map((p) => p.entry.name));
        for (const [state, band] of Object.entries(BAND_OF)) {
          const inScene = [...root.querySelectorAll(`svg.scene .band-${band} .scene-object`)].map((g) => g.getAttribute('data-package')!);
          const inTable = [...root.querySelectorAll(`table tbody tr[data-state="${state}"]`)].map((tr) => tr.getAttribute('data-package')!);
          expect(inScene).toEqual(inTable);
        }
      }),
      { numRuns: 40 },
    );
  }, 120_000);
});
