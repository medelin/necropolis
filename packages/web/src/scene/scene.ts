// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult, ScoredPackage } from '@necropolis/core';
import { installSceneKeyboard } from '../a11y';
import { svgEl } from '../dom';
import { bandCounter } from '../summary';
import { layout, planetArcPath } from './layout';
import type { LayoutVariant } from './layout';
import { LABEL_SIZE, buildShip } from './shapes';
import { buildStars } from './stars';

/**
 * Build the orbit scene as an SVG. Bands appear in DOM order formation, adrift, wreck,
 * no signal, so tab order follows the bands. Each package is a `buildShip` group.
 */
export function buildScene(
  result: AuditResult,
  variant: LayoutVariant,
  onOpen?: (pkg: ScoredPackage, opener: SVGGElement) => void,
  labelScale = 1,
): SVGSVGElement {
  const model = layout(result, variant, labelScale);
  const k = model.labelScale;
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
  const arc = planetArcPath(model.width, model.height);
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
          'font-size': String(LABEL_SIZE * k),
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
          y: String(labelY + LABEL_SIZE * k + 4),
          class: 'band-count',
          'data-band': band.id,
          'font-size': String(LABEL_SIZE * k),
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
