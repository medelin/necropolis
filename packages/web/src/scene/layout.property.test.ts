// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { AuditResult, ScoredPackage, State } from '@necropolis/core';
import { layout, type LayoutVariant, type SceneObject } from './layout.js';

const STATES: State[] = ['alive', 'adrift', 'wreck', 'unknown'];

function makePackage(i: number, state: State, contaminated: boolean, nameSeed: string): ScoredPackage {
  return {
    entry: { name: `${nameSeed}-${i}`, ecosystem: i % 2 === 0 ? 'pypi' : 'npm' },
    state,
    contaminated,
    ringCount: contaminated ? 1 : 0,
    advisoryCount: contaminated ? 1 : 0,
    evidence: [],
    epitaph: '',
  };
}

function makeResult(specs: Array<{ state: State; contaminated: boolean; seed: string }>): AuditResult {
  const packages = specs.map((s, i) => makePackage(i, s.state, s.contaminated, s.seed));
  return {
    summary: {
      alive: packages.filter((p) => p.state === 'alive').length,
      adrift: packages.filter((p) => p.state === 'adrift').length,
      wreck: packages.filter((p) => p.state === 'wreck').length,
      unknown: packages.filter((p) => p.state === 'unknown').length,
      contaminated: packages.filter((p) => p.contaminated).length,
    },
    packages,
    warnings: [],
  };
}

const specArb = fc.record({
  state: fc.constantFrom(...STATES),
  contaminated: fc.boolean(),
  seed: fc.stringMatching(/^[a-z0-9_.-]{0,12}$/),
});

/** Mixed distribution, 0 to 150 packages. */
const mixedArb = fc.array(specArb, { maxLength: 150 }).map(makeResult);

/** Every package in one band; count chosen to cross the 60-object shrink threshold. */
const skewedArb = fc
  .record({
    state: fc.constantFrom(...STATES),
    count: fc.oneof(fc.integer({ min: 0, max: 150 }), fc.integer({ min: 55, max: 66 }), fc.constant(150)),
    specs: fc.array(specArb, { minLength: 150, maxLength: 150 }),
  })
  .map(({ state, count, specs }) => makeResult(specs.slice(0, count).map((s) => ({ ...s, state }))));

/** Weighted towards one band with a few stragglers elsewhere (>60 in one band). */
const heavyBandArb = fc
  .record({
    heavy: fc.constantFrom(...STATES),
    heavyCount: fc.integer({ min: 61, max: 140 }),
    others: fc.array(specArb, { maxLength: 10 }),
    flags: fc.array(fc.boolean(), { minLength: 140, maxLength: 140 }),
  })
  .map(({ heavy, heavyCount, others, flags }) =>
    makeResult([
      ...flags.slice(0, heavyCount).map((c, i) => ({ state: heavy, contaminated: c, seed: `h${i}` })),
      ...others,
    ]),
  );

const resultArb = fc.oneof(mixedArb, skewedArb, heavyBandArb);

function hitSize(o: SceneObject): number {
  return Math.max(o.scale === 1 ? 56 : 32, 44);
}

function rect(o: SceneObject) {
  const h = hitSize(o) / 2;
  return { l: o.x - h, r: o.x + h, t: o.y - h, b: o.y + h };
}

const EPS = 1e-6;

function allObjects(result: AuditResult, variant: LayoutVariant) {
  const lay = layout(result, variant);
  return { lay, objects: lay.bands.flatMap((b) => b.objects) };
}

describe('Property 1: placement never overlaps and never leaves the viewBox', () => {
  for (const variant of ['wide', 'narrow'] as const) {
    it(`no overlap and inside the viewBox (${variant})`, () => {
      fc.assert(
        fc.property(resultArb, (result) => {
          const { lay, objects } = allObjects(result, variant);
          expect(objects.length).toBe(result.packages.length);

          for (const o of objects) {
            const r = rect(o);
            expect(r.l).toBeGreaterThanOrEqual(-EPS);
            expect(r.t).toBeGreaterThanOrEqual(-EPS);
            expect(r.r).toBeLessThanOrEqual(lay.width + EPS);
            expect(r.b).toBeLessThanOrEqual(lay.height + EPS);
          }

          for (let i = 0; i < objects.length; i++) {
            const a = rect(objects[i]);
            for (let j = i + 1; j < objects.length; j++) {
              const b = rect(objects[j]);
              const overlaps = a.l < b.r - EPS && b.l < a.r - EPS && a.t < b.b - EPS && b.t < a.b - EPS;
              if (overlaps) {
                throw new Error(`${objects[i].pkg.entry.name} overlaps ${objects[j].pkg.entry.name}`);
              }
            }
          }
        }),
        { numRuns: 100 },
      );
    });

    it(`is deterministic (${variant})`, () => {
      fc.assert(
        fc.property(resultArb, (result) => {
          const pos = (r: AuditResult) =>
            allObjects(r, variant).objects.map((o) => [o.pkg.entry.name, o.bandId, o.x, o.y, o.scale]);
          expect(pos(result)).toEqual(pos(result));
        }),
        { numRuns: 100 },
      );
    });
  }
});
