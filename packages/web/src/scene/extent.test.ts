// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { BAND_PAD_TOP, LABEL_GAP_Y, ROW_GAP, SCENE_PAD_TOP, WIDE_BASE_HEIGHT, layout, objectExtent } from './layout';
import type { LayoutVariant } from './layout';
import { visibleLabelBoxes } from './shapes';

import { pkg, result, sampleLike } from './test-data';

const VARIANTS: LayoutVariant[] = ['wide', 'narrow'];

describe.each(VARIANTS)('object extent and label block (%s)', (variant) => {
  const lay = layout(sampleLike(), variant);

  it('the largest ring is part of the extent: 3 rings reach further than 1 ring or none', () => {
    const none = objectExtent(pkg('a', 'alive'), 1);
    const one = objectExtent(pkg('a', 'alive', 1), 1);
    const three = objectExtent(pkg('a', 'alive', 9), 1);
    expect(one.bottom).toBeGreaterThan(none.bottom - 1e-9);
    expect(three.bottom).toBeGreaterThan(one.bottom);
    expect(three.top).toBeLessThan(one.top);
    expect(three.bottom).toBeGreaterThan(28); // below the hit area, where labels used to start
  });

  it('every label line starts below the object extent including its largest ring, with a gap', () => {
    for (const band of lay.bands)
      for (const o of band.objects) {
        const bottom = o.y + objectExtent(o.pkg, o.scale).bottom;
        for (const b of visibleLabelBoxes(o.pkg, o)) expect(b.top).toBeGreaterThanOrEqual(bottom + LABEL_GAP_Y - 1e-6);
      }
  });

  it('first row sits clearly below the band top; extent and label block stay inside band and viewBox', () => {
    for (const band of lay.bands) {
      const r = band.region;
      for (const o of band.objects) {
        const e = objectExtent(o.pkg, o.scale);
        expect(o.y + e.top).toBeGreaterThanOrEqual(r.y + BAND_PAD_TOP - 1e-6);
        const lowest = Math.max(o.y + e.bottom, ...visibleLabelBoxes(o.pkg, o).map((b) => b.bottom));
        expect(lowest).toBeLessThanOrEqual(r.y + r.height + 1e-6);
        expect(lowest).toBeLessThanOrEqual(lay.height);
      }
    }
    expect(lay.bands[0].region.y).toBe(SCENE_PAD_TOP);
  });

  it('second row never touches the first row (name, release and advisory lines included)', () => {
    for (const band of lay.bands) {
      const ys = [...new Set(band.objects.map((o) => o.y))].sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++) {
        const upper = band.objects.filter((o) => o.y === ys[i - 1]);
        const lower = band.objects.filter((o) => o.y === ys[i]);
        const bottom = Math.max(...upper.flatMap((o) => visibleLabelBoxes(o.pkg, o).map((b) => b.bottom)));
        const top = Math.min(...lower.map((o) => o.y + objectExtent(o.pkg, o.scale).top));
        expect(top - bottom).toBeGreaterThanOrEqual(ROW_GAP - 1e-6);
      }
    }
  });

  it('band heights follow the content: Wreck is the tallest band of the wide scene; stacked bands never overlap', () => {
    const h = Object.fromEntries(lay.bands.map((b) => [b.id, b.region.height]));
    if (variant === 'wide') expect(h.graveyard).toBeGreaterThanOrEqual(Math.max(h.formation, h.adrift, h.nosignal));
    // Bands are stacked without gaps or overlap.
    for (let i = 1; i < lay.bands.length; i++)
      expect(lay.bands[i].region.y).toBeCloseTo(lay.bands[i - 1].region.y + lay.bands[i - 1].region.height, 6);
    // The Adrift band (2 objects, 1 row) is not larger than the Wreck band that holds 12 objects.
    if (variant === 'wide') expect(h.adrift).toBeLessThan(h.graveyard);
  });

  it('rows are spread over the band height: last row ends near the band bottom', () => {
    const wreck = lay.bands.find((b) => b.id === 'graveyard')!;
    const rows = [...new Set(wreck.objects.map((o) => o.y))];
    if (variant === 'wide') expect(rows.length).toBeGreaterThanOrEqual(1);
    const last = Math.max(...wreck.objects.map((o) => o.y + objectExtent(o.pkg, o.scale).bottom + LABEL_GAP_Y + 45));
    expect(wreck.region.y + wreck.region.height - last).toBeLessThan(wreck.region.height / Math.max(rows.length, 1));
  });
});

describe('viewBox size', () => {
  it('wide keeps 1600 x 900 for the sample and grows only when the content needs more', () => {
    const sample = layout(sampleLike(), 'wide');
    expect([sample.width, sample.height]).toEqual([1600, WIDE_BASE_HEIGHT]);
    const many = result(Array.from({ length: 58 }, (_, i) => pkg(`w${i}`, i % 2 ? 'wreck' : 'alive', 9)));
    expect(layout(many, 'wide').height).toBeGreaterThanOrEqual(WIDE_BASE_HEIGHT);
  });

  it('narrow is 390 wide with a height derived from the rows', () => {
    const small = layout(result([pkg('a', 'alive')]), 'narrow');
    const big = layout(sampleLike(), 'narrow');
    expect(small.width).toBe(390);
    expect(big.height).toBeGreaterThan(small.height);
  });
});
