// SPDX-License-Identifier: AGPL-3.0-only

import { svgEl } from '../dom';
import type { LayoutVariant } from './layout';

/** Fixed seed so the star layers are identical on every render (design-system.md). */
export const STAR_SEED = 0x6e65;

/** Star layers, back to front: count, radius, opacity. */
export const STAR_LAYERS = [
  { count: 40, r: 0.8, opacity: 0.35 },
  { count: 24, r: 1.2, opacity: 0.55 },
  { count: 10, r: 1.8, opacity: 0.8 },
] as const;

export interface Star {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly opacity: number;
}

/** Small deterministic generator (LCG); no Math.random so the scene never changes between renders. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** Star positions for the three layers (index 0 is the back layer). Pure: same inputs, same output. */
export function starLayers(
  width: number,
  height: number,
  variant: LayoutVariant,
  seed: number = STAR_SEED,
): Star[][] {
  const rand = lcg(seed);
  const scale = variant === 'wide' ? 1 : 0.6;
  return STAR_LAYERS.map((layer) => {
    const n = Math.round(layer.count * scale);
    const stars: Star[] = [];
    for (let i = 0; i < n; i++) {
      stars.push({
        cx: Number((rand() * width).toFixed(1)),
        cy: Number((rand() * height * 0.9).toFixed(1)),
        r: layer.r,
        opacity: layer.opacity,
      });
    }
    return stars;
  });
}

/**
 * The three star layers as one SVG group. Only the outer `.stars` group is animated by CSS
 * (120 s cycle, see styles/motion.css); individual stars never animate.
 */
export function buildStars(width: number, height: number, variant: LayoutVariant): SVGGElement {
  const stars = svgEl('g', { class: 'stars', 'aria-hidden': 'true' });
  starLayers(width, height, variant).forEach((layer, index) => {
    const g = svgEl('g', { class: `star-layer star-layer-${index + 1}` });
    for (const s of layer) {
      g.appendChild(
        svgEl('circle', {
          cx: String(s.cx),
          cy: String(s.cy),
          r: String(s.r),
          style: 'fill:var(--text)',
          'fill-opacity': String(s.opacity),
        }),
      );
    }
    stars.appendChild(g);
  });
  return stars;
}
