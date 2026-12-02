// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult, ScoredPackage } from '@necropolis/core';
import { installSceneKeyboard } from '../a11y';
import { svgEl } from '../dom';
import { bandCounter } from '../summary';
import { layout } from './layout';
import type { LayoutVariant } from './layout';
import { LABEL_SIZE, buildShip } from './shapes';

/** Fixed seed so the star layers are identical on every render (design-system.md). */
const STAR_SEED = 0x6e65;
/** Star layers: count, radius, opacity. Three layers, back to front. */
const STAR_LAYERS = [
  { count: 40, r: 0.8, opacity: 0.35 },
  { count: 24, r: 1.2, opacity: 0.55 },
  { count: 10, r: 1.8, opacity: 0.8 },
] as const;

/** Small deterministic generator (LCG); no Math.random so the scene never changes between renders. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function buildStars(width: number, height: number, variant: LayoutVariant): SVGGElement {
  const rand = lcg(STAR_SEED);
  const stars = svgEl('g', { class: 'stars', 'aria-hidden': 'true' });
  const scale = variant === 'wide' ? 1 : 0.6;
  STAR_LAYERS.forEach((layer, index) => {
    const g = svgEl('g', { class: `star-layer star-layer-${index + 1}` });
    const n = Math.round(layer.count * scale);
    for (let i = 0; i < n; i++) {
      g.appendChild(
        svgEl('circle', {
          cx: (rand() * width).toFixed(1),
          cy: (rand() * height * 0.9).toFixed(1),
          r: String(layer.r),
          style: 'fill:var(--text)',
          'fill-opacity': String(layer.opacity),
        }),
      );
    }
    stars.appendChild(g);
  });
  return stars;
}

/**
 * Build the orbit scene as an SVG. Bands appear in DOM order formation, adrift, wreck,
 * no signal, so tab order follows the bands. Each package is a `buildShip` group.
 */
export function buildScene(
  result: AuditResult,
  variant: LayoutVariant,
  onOpen?: (pkg: ScoredPackage, opener: SVGGElement) => void,
): SVGSVGElement {
  const model = layout(result, variant);
  const svg = svgEl('svg', {
    viewBox: `0 0 ${model.width} ${model.height}`,
    width: '100%',
    role: 'group',
    'aria-label': 'Orbit scene',
    class: `scene scene-${variant}`,
    preserveAspectRatio: 'xMidYMid meet',
  });

  svg.appendChild(buildStars(model.width, model.height, variant));

  // Dark planet arc rising from the bottom edge, with a thin glow.
  const w = model.width;
  const h = model.height;
  const rise = Math.min(h * 0.16, 140);
  const arc = `M ${-w * 0.1} ${h} Q ${w / 2} ${h - rise} ${w * 1.1} ${h} Z`;
  svg.appendChild(
    svgEl('path', {
      d: arc,
      class: 'planet',
      style: 'fill:var(--void);stroke:var(--spectre);stroke-width:1.5',
      'stroke-opacity': '0.6',
    }),
  );

  for (const band of model.bands) {
    const group = svgEl('g', { class: `band band-${band.id}`, 'data-band': band.id });
    const r = band.region;
    group.appendChild(
      svgEl('rect', {
        x: String(r.x),
        y: (r.y + 2).toFixed(1),
        width: String(r.width - 4),
        height: Math.max(0, r.height - 4).toFixed(1),
        rx: '10',
        class: 'band-frame',
        'aria-hidden': 'true',
        style: 'fill:none;stroke:var(--line);stroke-width:1',
        'stroke-opacity': '0.6',
      }),
    );
    const labelX = 8;
    const labelY = r.y + 24;
    group.appendChild(
      svgEl(
        'text',
        {
          x: String(labelX),
          y: String(labelY),
          class: 'band-label',
          'font-size': String(LABEL_SIZE),
          style: 'fill:var(--muted)',
        },
        band.label,
      ),
    );
    group.appendChild(
      svgEl(
        'text',
        {
          x: String(labelX),
          y: String(labelY + LABEL_SIZE + 4),
          class: 'band-count',
          'data-band': band.id,
          'font-size': String(LABEL_SIZE),
          style: 'fill:var(--text)',
        },
        String(bandCounter(result.summary, band.id)),
      ),
    );
    for (const obj of band.objects) {
      const ship = buildShip(obj.pkg, obj);
      if (onOpen) {
        const open = () => onOpen(obj.pkg, ship);
        ship.addEventListener('click', open);
        ship.addEventListener('keydown', (event) => {
          if (event.target !== ship) return;
          if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
            event.preventDefault();
            open();
          }
        });
      }
      group.appendChild(ship);
    }
    svg.appendChild(group);
  }
  installSceneKeyboard(svg);
  return svg;
}
