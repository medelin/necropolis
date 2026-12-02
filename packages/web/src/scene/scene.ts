// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult, ScoredPackage, State } from '@necropolis/core';
import { svgEl } from '../dom';
import { layout } from './layout';
import type { LayoutVariant, SceneObject } from './layout';

/** Names longer than this are cut with an ellipsis in the scene; the full name is in the tooltip. */
const MAX_LABEL_CHARS = 16;
/** Smallest label size, in viewBox units (design-system.md: 13 px). */
const LABEL_SIZE = 13;
/** Placeholder radius at scale 1 (56 px object). Final shapes arrive in task 6. */
const PLACEHOLDER_RADIUS = 28;

const STATE_TEXT: Record<State, string> = {
  alive: 'in formation',
  adrift: 'adrift',
  wreck: 'wreck',
  unknown: 'no signal',
};

function labelFor(name: string): string {
  return name.length > MAX_LABEL_CHARS ? `${name.slice(0, MAX_LABEL_CHARS - 1)}…` : name;
}

function describePackage(pkg: ScoredPackage): string {
  const parts = [pkg.entry.name, STATE_TEXT[pkg.state]];
  if (pkg.contaminated) {
    parts.push(pkg.advisoryCount === 1 ? '1 advisory' : `${pkg.advisoryCount} advisories`);
  }
  return parts.join(', ');
}

function buildObject(obj: SceneObject): SVGGElement {
  const { pkg } = obj;
  const name = pkg.entry.name;
  const r = PLACEHOLDER_RADIUS * obj.scale;
  const g = svgEl('g', {
    role: 'button',
    tabindex: '0',
    class: `scene-object state-${pkg.state}`,
    'data-package': name,
    'data-state': pkg.state,
    'data-band': obj.bandId,
    'aria-label': describePackage(pkg),
    transform: `translate(${obj.x.toFixed(2)} ${obj.y.toFixed(2)})`,
  });
  g.appendChild(svgEl('title', {}, name));
  g.appendChild(
    svgEl('circle', {
      r: r.toFixed(2),
      style: 'fill:var(--panel,#0e1424);stroke:var(--hull,#aab3c5);stroke-width:2',
    }),
  );
  g.appendChild(
    svgEl(
      'text',
      {
        y: (r + LABEL_SIZE + 2).toFixed(2),
        'text-anchor': 'middle',
        'font-size': String(LABEL_SIZE),
        style: 'fill:var(--text,#e8ecf5);font-family:"IBM Plex Mono",monospace',
      },
      labelFor(name),
    ),
  );
  return g;
}

/**
 * Build the orbit scene as an SVG. Bands appear in DOM order formation, adrift, wreck,
 * no signal, so tab order follows the bands. Objects are labelled placeholders.
 */
export function buildScene(result: AuditResult, variant: LayoutVariant): SVGSVGElement {
  const model = layout(result, variant);
  const svg = svgEl('svg', {
    viewBox: `0 0 ${model.width} ${model.height}`,
    width: '100%',
    role: 'group',
    'aria-label': 'Orbit scene',
    class: `scene scene-${variant}`,
    preserveAspectRatio: 'xMidYMid meet',
  });

  // Planet arc rising from the bottom edge, with a thin glow.
  const w = model.width;
  const h = model.height;
  const arc = `M ${-w * 0.1} ${h} Q ${w / 2} ${h * 0.84} ${w * 1.1} ${h} Z`;
  svg.appendChild(
    svgEl('path', {
      d: arc,
      class: 'planet',
      style: 'fill:var(--void,#05070d);stroke:var(--spectre,#b79cff);stroke-width:1.5;stroke-opacity:0.6',
    }),
  );

  for (const band of model.bands) {
    const group = svgEl('g', { class: `band band-${band.id}`, 'data-band': band.id });
    const labelX = 8;
    const labelY = band.region.y + 22;
    group.appendChild(
      svgEl(
        'text',
        {
          x: String(labelX),
          y: String(labelY),
          class: 'band-label',
          'font-size': String(LABEL_SIZE),
          style: 'fill:var(--muted,#9aa3b8)',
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
          style: 'fill:var(--text,#e8ecf5);font-family:"IBM Plex Mono",monospace',
        },
        String(band.count),
      ),
    );
    for (const obj of band.objects) group.appendChild(buildObject(obj));
    svg.appendChild(group);
  }
  return svg;
}
