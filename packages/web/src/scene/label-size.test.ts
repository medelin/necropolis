// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest';
import { LABEL_CHAR_WIDTH, MAX_LABEL_SCALE, labelScaleFor, layout } from './layout';
import { buildScene } from './scene';
import { visibleLabelBoxes } from './shapes';
import { pkg, result, sampleLike } from './test-data';

/** Rendered size in CSS px of a font of `units` viewBox units: units x container width / viewBox width. */
const rendered = (units: number, containerPx: number, viewBoxWidth: number) => (units * containerPx) / viewBoxWidth;

/** Font sizes (viewBox units) of every label text in the scene. */
function labelFontSizes(svg: SVGSVGElement): number[] {
  const sel = 'text.ship-label, text.band-label, text.band-count, text.badge-count';
  return [...svg.querySelectorAll(sel)].map((t) => Number(t.getAttribute('font-size')));
}

describe('smallest label is at least 13 CSS px (Requirement 7.14)', () => {
  for (const px of [1280, 1366, 1440, 1599, 1600, 1920, 2560]) {
    it(`wide scene rendered at ${px} px`, () => {
      const k = labelScaleFor(px, 'wide');
      const svg = buildScene(sampleLike(), 'wide', undefined, k);
      const vbWidth = Number(svg.getAttribute('viewBox')!.split(' ')[2]);
      const sizes = labelFontSizes(svg);
      expect(sizes.length).toBeGreaterThan(0);
      expect(Math.min(...sizes.map((u) => rendered(u, px, vbWidth)))).toBeGreaterThanOrEqual(13 - 1e-9);
    });
  }

  it('narrow scene at 390 px keeps 13 px labels', () => {
    const svg = buildScene(sampleLike(), 'narrow', undefined, labelScaleFor(390, 'narrow'));
    const vbWidth = Number(svg.getAttribute('viewBox')!.split(' ')[2]);
    expect(Math.min(...labelFontSizes(svg).map((u) => rendered(u, 390, vbWidth)))).toBeGreaterThanOrEqual(13);
  });

  it('the factor is 1 from 1600 px up, grows below, and is bounded', () => {
    expect(labelScaleFor(1600, 'wide')).toBe(1);
    expect(labelScaleFor(2400, 'wide')).toBe(1);
    expect(labelScaleFor(1366, 'wide')).toBeGreaterThan(1.17);
    expect(labelScaleFor(1280, 'wide')).toBe(MAX_LABEL_SCALE);
    expect(labelScaleFor(300, 'wide')).toBe(MAX_LABEL_SCALE);
    expect(labelScaleFor(0, 'wide')).toBe(1);
    expect(labelScaleFor(1280, 'narrow')).toBe(1);
  });

  it('enlarged labels keep the no-overlap and inside-the-viewBox guarantees at 1280 and 1366 px', () => {
    const sets = [
      sampleLike(),
      result(Array.from({ length: 150 }, (_, i) => pkg(`${'n'.repeat(1 + (i % 39))}-${i}`, (['alive', 'adrift', 'wreck', 'unknown'] as const)[i % 4], i % 5 === 0 ? i : 0))),
      result(Array.from({ length: 150 }, (_, i) => pkg(`${'w'.repeat(1 + (i % 39))}-${i}`, 'wreck', i % 2 ? 7 : 0))),
    ];
    for (const px of [1280, 1366]) {
      const k = labelScaleFor(px, 'wide');
      for (const r of sets) {
        const lay = layout(r, 'wide', k);
        const objects = lay.bands.flatMap((b) => b.objects);
        const boxes = objects.flatMap((o) => visibleLabelBoxes(o.pkg, o).map((b) => ({ ...b, owner: o.pkg.entry.name })));
        for (const b of boxes) {
          expect(b.left).toBeGreaterThanOrEqual(-1e-6);
          expect(b.right).toBeLessThanOrEqual(lay.width + 1e-6);
          expect(b.bottom).toBeLessThanOrEqual(lay.height + 1e-6);
        }
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i];
            const b = boxes[j];
            const hit = a.left < b.right - 1e-6 && b.left < a.right - 1e-6 && a.top < b.bottom - 1e-6 && b.top < a.bottom - 1e-6;
            if (hit) throw new Error(`label of ${a.owner} overlaps label of ${b.owner} at ${px} px`);
          }
        }
        // Label width estimate follows the factor: every label fits its slot.
        for (const o of objects) for (const b of visibleLabelBoxes(o.pkg, o)) expect(b.right - b.left).toBeLessThanOrEqual(o.labelChars * LABEL_CHAR_WIDTH * k + 1e-6);
      }
    }
  });
});
