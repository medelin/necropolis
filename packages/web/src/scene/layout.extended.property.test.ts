// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { AuditResult, ScoredPackage, State } from '@necropolis/core';
import { layout, type LayoutVariant, type SceneObject } from './layout.js';
import { visibleLabelBoxes } from './shapes.js';
import { pkg, result } from './test-data.js';

const STATES: State[] = ['alive', 'adrift', 'wreck', 'unknown'];
const EPS = 1e-6;
/** The viewports of Requirements 10.1 and 10.2 with the variant shown there. */
const VIEWPORTS: Array<{ px: number; variant: LayoutVariant }> = [
  { px: 1280, variant: 'wide' },
  { px: 390, variant: 'narrow' },
];

/** Package with a unique name of 1 to 40 characters, a random advisory count and every state. */
const pkgArb = (state: State, index: number): fc.Arbitrary<ScoredPackage> =>
  fc
    .record({
      seed: fc.stringMatching(/^[a-z0-9_.-]{0,30}$/),
      advisories: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 150 })),
    })
    .map(({ seed, advisories }) => pkg(`${seed}-${index}`, state, advisories));

/** `count` packages, all in the band of `state`. */
const bandArb = (state: State, count: number): fc.Arbitrary<AuditResult> =>
  fc.tuple(...Array.from({ length: count }, (_, i) => pkgArb(state, i))).map((list) => result(list));

const hit = (o: SceneObject) => Math.max(o.scale === 1 ? 56 : 32, 44) / 2;

function expectInsideAndApart(r: AuditResult, variant: LayoutVariant, viewportPx: number): void {
  const lay = layout(r, variant);
  const objects = lay.bands.flatMap((b) => b.objects);
  expect(objects.length).toBe(r.packages.length);
  const toPx = viewportPx / lay.width; // the scene scales to the page width
  for (const o of objects) {
    const h = hit(o);
    expect(o.x - h).toBeGreaterThanOrEqual(-EPS);
    expect(o.y - h).toBeGreaterThanOrEqual(-EPS);
    expect((o.x + h) * toPx).toBeLessThanOrEqual(viewportPx + EPS); // fully on screen horizontally
    expect(o.y + h).toBeLessThanOrEqual(lay.height + EPS);
    for (const b of visibleLabelBoxes(o.pkg, o)) {
      expect(b.left).toBeGreaterThanOrEqual(-EPS);
      expect(b.right * toPx).toBeLessThanOrEqual(viewportPx + EPS);
    }
  }
  for (let i = 0; i < objects.length; i++) {
    for (let j = i + 1; j < objects.length; j++) {
      const a = objects[i];
      const b = objects[j];
      const ha = hit(a);
      const hb = hit(b);
      const apart = a.x + ha <= b.x - hb + EPS || b.x + hb <= a.x - ha + EPS || a.y + ha <= b.y - hb + EPS || b.y + hb <= a.y - ha + EPS;
      if (!apart) throw new Error(`${a.pkg.entry.name} overlaps ${b.pkg.entry.name}`);
    }
  }
}

describe('Extended layout properties (Requirements 9.3, 9.4, 9.5, 9.7, 10.1, 10.2)', () => {
  for (const state of STATES) {
    for (const { px, variant } of VIEWPORTS) {
      it(`150 packages in the ${state} band: no overlap, all on screen at ${px} px`, () => {
        fc.assert(fc.property(bandArb(state, 150), (r) => expectInsideAndApart(r, variant, px)), { numRuns: 8 });
      });
    }
  }

  for (const state of STATES) {
    it(`${state} band: 60 objects stay 56 px, 61 and more drop to 32 px, all inside both viewports`, () => {
      fc.assert(
        fc.property(fc.constantFrom(1, 59, 60, 61, 62, 100), (n) => {
          const r = result(Array.from({ length: n }, (_, i) => pkg(`p${i}`, state, i % 3 === 0 ? i + 1 : 0)));
          for (const { px, variant } of VIEWPORTS) {
            expectInsideAndApart(r, variant, px);
            const objects = layout(r, variant).bands.flatMap((b) => b.objects);
            for (const o of objects) expect(o.scale).toBe(n > 60 ? 0.57 : 1);
          }
        }),
        { numRuns: 12 },
      );
    });
  }

  it('mixed bands on both sides of the limit: the limit applies to each band separately', () => {
    fc.assert(
      fc.property(fc.integer({ min: 55, max: 66 }), fc.integer({ min: 0, max: 40 }), (big, small) => {
        const list = [
          ...Array.from({ length: big }, (_, i) => pkg(`a${i}`, 'alive')),
          ...Array.from({ length: small }, (_, i) => pkg(`w${i}`, 'wreck', i % 2)),
        ];
        const r = result(list);
        for (const { px, variant } of VIEWPORTS) {
          expectInsideAndApart(r, variant, px);
          for (const band of layout(r, variant).bands) {
            for (const o of band.objects) expect(o.scale).toBe(band.count > 60 ? 0.57 : 1);
          }
        }
      }),
      { numRuns: 25 },
    );
  });

  it('identical positions for permuted input order', () => {
    const positions = (r: AuditResult, variant: LayoutVariant) =>
      new Map(
        layout(r, variant)
          .bands.flatMap((b) => b.objects)
          .map((o) => [o.pkg.entry.name, [o.bandId, o.x, o.y, o.scale, o.labelChars, o.labelLines, o.labelTop]] as const),
      );
    const arb = fc
      .tuple(...Array.from({ length: 150 }, (_, i) => fc.tuple(fc.constantFrom(...STATES), fc.integer({ min: 0, max: 20 })).map(([s, a]) => pkg(`pkg-${i}-${'x'.repeat(i % 30)}`, s, a))))
      .chain((list) => fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length, maxLength: list.length })));
    fc.assert(
      fc.property(arb, ([list, shuffled]) => {
        for (const variant of ['wide', 'narrow'] as const) {
          expect(positions(result(shuffled), variant)).toEqual(positions(result(list), variant));
        }
      }),
      { numRuns: 15 },
    );
  });
});
