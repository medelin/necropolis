// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest';
import type { AuditResult } from '@necropolis/core';
import { LABEL_CHAR_WIDTH, planetArcY, type LayoutVariant } from './layout';
import { buildScene } from './scene';
import { pkg, result, sampleLike } from './test-data';

const num = (el: Element, a: string) => Number(el.getAttribute(a));

/** Arc height at x, from the `.planet` path actually drawn: M x0 h Q cx cy x1 h Z. */
function arcFromDom(svg: SVGSVGElement): (x: number) => number {
  const d = svg.querySelector('path.planet')!.getAttribute('d')!;
  const [x0, y0, cx, cy, x1] = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  return (x) => {
    const t = (x - x0) / (x1 - x0); // x is linear in t for this symmetric curve
    if (t <= 0 || t >= 1) return y0;
    return (1 - t) ** 2 * y0 + 2 * t * (1 - t) * cy + t ** 2 * y0 + 0 * cx;
  };
}

const cases: Array<[string, AuditResult]> = [
  ['sample-like', sampleLike()],
  ['empty "No signal" band', result([pkg('a', 'alive'), pkg('b', 'wreck', 2)])],
  ['no packages', result([])],
  ['only unknown', result(Array.from({ length: 5 }, (_, i) => pkg(`u${i}`, 'unknown')))],
  ['150 wrecks', result(Array.from({ length: 150 }, (_, i) => pkg(`w${i}`, 'wreck')))],
];

describe.each(['wide', 'narrow'] as LayoutVariant[])('bands and labels stay clear of the planet arc (%s)', (variant) => {
  for (const [name, data] of cases) {
    for (const k of variant === 'wide' ? [1, 1.25] : [1]) {
      it(`${name}, label factor ${k}`, () => {
        const svg = buildScene(data, variant, undefined, k);
        const [, , w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number);
        const arcY = arcFromDom(svg);
        for (const x of [0, w / 4, w / 2, (3 * w) / 4, w]) expect(arcY(x)).toBeCloseTo(planetArcY(w, h, x), 6);

        const topOver = (x0: number, x1: number) => {
          let top = Infinity;
          for (let i = 0; i <= 200; i++) top = Math.min(top, arcY(x0 + ((x1 - x0) * i) / 200));
          return top;
        };
        const bands = [...svg.querySelectorAll('g.band')];
        expect(bands.length).toBe(4); // empty bands are drawn too
        for (const band of bands) {
          const frame = band.querySelector('rect.band-frame')!;
          const fx = num(frame, 'x');
          expect(num(frame, 'y') + num(frame, 'height')).toBeLessThan(topOver(fx, fx + num(frame, 'width')));
          for (const t of band.querySelectorAll('text.band-label, text.band-count')) {
            const size = num(t, 'font-size');
            const x = num(t, 'x');
            const width = (t.textContent ?? '').length * LABEL_CHAR_WIDTH * (size / 13);
            expect(num(t, 'y') + size * 0.25).toBeLessThan(topOver(x, x + width));
          }
          for (const t of band.querySelectorAll('g.scene-object text')) {
            // object labels sit inside the band, which is already above the arc
            const g = t.closest('g.scene-object')!;
            const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(g.getAttribute('transform')!)!;
            expect(Number(m[2]) + num(t, 'y') + 2).toBeLessThan(topOver(Number(m[1]) - 100, Number(m[1]) + 100));
          }
        }
        // the arc is still drawn and still rises from the bottom edge
        expect(arcY(w / 2)).toBeLessThan(h);
      });
    }
  }
});
