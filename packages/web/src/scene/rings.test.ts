// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ScoredPackage } from '@necropolis/core';
import { buildShip } from './shapes';
import type { SceneObject } from './layout';

/**
 * Property 4: ring count mapping.
 * The scene reads `ringCount` from core; the expected value here comes from Requirement 7.9 itself,
 * so the test checks the spec table against what is drawn.
 */
function expectedRings(n: number): 0 | 1 | 2 | 3 {
  return n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : 3;
}

const STATES = ['alive', 'adrift', 'wreck', 'unknown'] as const;

function pkg(state: (typeof STATES)[number], advisoryCount: number): ScoredPackage {
  return {
    entry: { name: 'sample', ecosystem: 'npm' },
    state,
    contaminated: advisoryCount > 0,
    ringCount: expectedRings(advisoryCount),
    advisoryCount,
    evidence: [],
    epitaph: '',
    ...(state === 'wreck' ? { wreckReason: 'deprecated' } : {}),
  } as ScoredPackage;
}

function ship(p: ScoredPackage, scale: 1 | 0.57): SVGGElement {
  const obj: SceneObject = { pkg: p, bandId: 'formation', x: 0, y: 0, scale, labelChars: 17, labelLines: 3, labelTop: 34, labelScale: 1 };
  return buildShip(p, obj);
}

describe('contamination rings (Property 4)', () => {
  // **Validates: Requirements 7.8, 7.9**
  it('draws 1, 2 or 3 rings for 1-2, 3-5, 6+ advisories, none for 0, and the badge shows the count', () => {
    fc.assert(
      fc.property(fc.constantFrom(...STATES), fc.integer({ min: 0, max: 500 }), fc.constantFrom<1 | 0.57>(1, 0.57), (state, n, scale) => {
        const g = ship(pkg(state, n), scale);
        const rings = g.querySelectorAll('.contamination-ring');
        expect(rings.length).toBe(expectedRings(n));
        if (n === 0) {
          expect(g.querySelector('.contamination')).toBeNull();
          return;
        }
        expect(g.querySelector('.badge-count')!.textContent).toBe(String(n));
        expect(g.querySelector('.contamination-label')!.textContent).toBe(n === 1 ? '1 advisory' : `${n} advisories`);
        for (const r of rings) expect(r.getAttribute('style')).toContain('var(--hazard)');
      }),
    );
  });

  it('words the badge label in singular for 1 and plural otherwise (counts 1, 2, 3)', () => {
    const label = (n: number) => ship(pkg('alive', n), 1).querySelector('.contamination-label')!.textContent;
    expect(label(1)).toBe('1 advisory');
    expect(label(2)).toBe('2 advisories');
    expect(label(3)).toBe('3 advisories');
    expect(ship(pkg('alive', 1), 1).querySelectorAll('.contamination-ring').length).toBe(1);
  });

  it('keeps the label at 13 units or more and adds no motion', () => {
    const g = ship(pkg('wreck', 7), 0.57);
    for (const t of g.querySelectorAll('.contamination text')) {
      expect(Number(t.getAttribute('font-size'))).toBeGreaterThanOrEqual(13);
    }
    expect(g.querySelectorAll('.contamination-ring').length).toBe(3);
    expect(g.querySelector('.contamination animate, .contamination animateTransform')).toBeNull();
  });
});
