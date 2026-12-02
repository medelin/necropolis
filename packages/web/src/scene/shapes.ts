// SPDX-License-Identifier: AGPL-3.0-only

/**
 * State shapes of the orbit scene (design-system.md, "Object shapes").
 *
 * `buildShip` returns the `<g role="button" tabindex="0">` of one package. All geometry is plain SVG
 * made with `svgEl`; every fill and stroke is a design token (`var(--token)`). The group holds:
 *   - `<title>`: tooltip with the full name and `describe()`
 *   - `.ship-name` and `.ship-release`: text labels (13 units, the design-system minimum)
 *   - `.hit`: invisible hit area of at least 44 units
 *   - `.ship-art[data-shape]`: the state shape (distinct `data-shape` per state)
 *   - `.ship-overlay`: contamination rings, badge and advisory label when the package is contaminated
 */

import type { ScoredPackage } from '@necropolis/core';
import { svgEl } from '../dom';
import { MAX_DISPLAY_NAME, advisoryCountPhrase, describe, displayName, hasExplicitSignal, releasePhrase } from '../wording';
import { BADGE_OFFSET, BADGE_RADIUS, LABEL_CHAR_WIDTH, LABEL_LINE_STEP, RING_BASE_RADIUS, RING_STEP, checksum } from './layout';
import type { SceneObject } from './layout';

/** Colour tokens of design-system.md; shapes may only use these (or `none`). */
export type Token =
  | 'void'
  | 'panel'
  | 'nebula'
  | 'line'
  | 'text'
  | 'muted'
  | 'hull'
  | 'running'
  | 'engine'
  | 'drift'
  | 'rust'
  | 'hazard'
  | 'spectre';

/** Smallest label size in viewBox units (design-system.md: 13 px). */
export const LABEL_SIZE = 13;
/** Smallest hit area side length (Requirement 9.6). */
const MIN_HIT = 44;
/** Object size at scale 1. */
const OBJECT_SIZE = 56;

/** Vertical distance between two label lines of one object. */
const LINE_STEP = LABEL_LINE_STEP;

export interface LabelLine {
  kind: 'name' | 'release' | 'advisory';
  text: string;
  /** Baseline, relative to the object centre. */
  y: number;
}

/**
 * The label lines drawn for one object, in order. Compact objects (32 px) draw every line and show
 * them only on focus or hover. Otherwise the slot's `labelChars` decides: the name is cut to fit,
 * and the release and advisory lines are drawn only when they fit whole and the row pitch allows
 * three lines. Lines close up, so a hidden line leaves no gap. Hidden lines stay available in the
 * tooltip, the accessible description and the table.
 */
export function labelPlan(pkg: ScoredPackage, obj: SceneObject): LabelLine[] {
  const compact = obj.scale < 1;
  const maxChars = compact ? MAX_DISPLAY_NAME : Math.min(MAX_DISPLAY_NAME, obj.labelChars);
  const lines: LabelLine[] = [];
  // The block starts below the band's largest extent (rings included); the baseline sits one cap height lower.
  const k = obj.labelScale;
  const step = LINE_STEP * k;
  let y = obj.labelTop + LABEL_SIZE * k;
  if (maxChars >= 2) {
    lines.push({ kind: 'name', text: displayName(pkg.entry.name, maxChars), y });
    y += step;
  }
  const fits = (t: string) => compact || (obj.labelLines === 3 && Array.from(t).length <= obj.labelChars);
  const release = releasePhrase(pkg);
  if (fits(release)) {
    lines.push({ kind: 'release', text: release, y });
    y += step;
  }
  const advisory = advisoryCountPhrase(pkg.advisoryCount);
  if (pkg.contaminated && fits(advisory)) lines.push({ kind: 'advisory', text: advisory, y });
  return lines;
}

export interface LabelBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Boxes of the labels visible at rest, in viewBox coordinates. Width is the character count times
 * `LABEL_CHAR_WIDTH` (the documented estimate); height is one line step (15 units), from the cap line to just below the baseline.
 * Compact objects have none: their labels show on focus or hover only.
 */
export function visibleLabelBoxes(pkg: ScoredPackage, obj: SceneObject): LabelBox[] {
  if (obj.scale < 1) return [];
  return labelPlan(pkg, obj).map((l) => {
    const k = obj.labelScale;
    const half = (Array.from(l.text).length * LABEL_CHAR_WIDTH * k) / 2;
    return { left: obj.x - half, right: obj.x + half, top: obj.y + l.y - LABEL_SIZE * k, bottom: obj.y + l.y + 2 * k };
  });
}

export type ShapeKind = 'ship' | 'hull' | 'wreck' | 'wreck-presumed' | 'probe';

/** Rotation of an adrift hull in degrees, 20 to 35 inclusive, from the name checksum. */
export function driftAngle(name: string): number {
  return 20 + (checksum(name) % 16);
}

/** Shape kind drawn for a package. */
export function shapeKind(pkg: ScoredPackage): ShapeKind {
  switch (pkg.state) {
    case 'alive':
      return 'ship';
    case 'adrift':
      return 'hull';
    case 'wreck':
      return hasExplicitSignal(pkg) ? 'wreck' : 'wreck-presumed';
    default:
      return 'probe';
  }
}

const tok = (t: Token): string => `var(--${t})`;

function paint(fill: Token | 'none', stroke: Token | 'none', width = 2): string {
  const f = fill === 'none' ? 'none' : tok(fill);
  const s = stroke === 'none' ? 'none' : tok(stroke);
  return `fill:${f};stroke:${s};stroke-width:${width}`;
}

function path(d: string, fill: Token | 'none', stroke: Token | 'none', extra: Record<string, string> = {}): SVGPathElement {
  return svgEl('path', { d, style: paint(fill, stroke), 'stroke-linejoin': 'round', ...extra });
}

function circle(cx: number, cy: number, r: number, fill: Token | 'none', stroke: Token | 'none', extra: Record<string, string> = {}): SVGCircleElement {
  return svgEl('circle', { cx: String(cx), cy: String(cy), r: String(r), style: paint(fill, stroke, 1), ...extra });
}

/** Whole hull, bow to the right. About 48 wide and 16 tall, centred on the origin. */
const HULL = 'M -22 -8 L 12 -8 L 24 0 L 12 8 L -22 8 Z';
/** The two halves of a broken hull. */
const HULL_REAR = 'M -22 -8 L -4 -8 L -8 -2 L -3 3 L -7 8 L -22 8 Z';
const HULL_FRONT = 'M 2 -8 L 12 -8 L 24 0 L 12 8 L -1 8 L 3 2 L -1 -3 Z';

function aliveArt(): SVGGElement {
  const g = svgEl('g');
  g.appendChild(svgEl('circle', { cx: '-26', cy: '0', r: '7', style: paint('engine', 'none', 0), 'fill-opacity': '0.45', class: 'engine-glow' }));
  g.appendChild(path(HULL, 'panel', 'hull'));
  g.appendChild(path('M -22 -3 L -28 -3 L -28 3 L -22 3 Z', 'engine', 'none', { class: 'engine' }));
  g.appendChild(circle(-2, -8, 2.5, 'running', 'none', { class: 'running-light' }));
  g.appendChild(circle(-2, 8, 2.5, 'running', 'none', { class: 'running-light' }));
  return g;
}

function adriftArt(name: string): SVGGElement {
  const g = svgEl('g');
  const hull = svgEl('g', { transform: `rotate(${driftAngle(name)})`, class: 'drift-hull' });
  hull.appendChild(path(HULL, 'panel', 'drift'));
  g.appendChild(hull);
  return g;
}

function wreckArt(presumed: boolean): SVGGElement {
  const g = svgEl('g');
  const dash: Record<string, string> = presumed ? { 'stroke-dasharray': '4 3' } : {};
  const fill: Token | 'none' = presumed ? 'none' : 'panel';
  g.appendChild(path(HULL_REAR, fill, 'rust', { class: 'hull-part', ...dash }));
  g.appendChild(svgEl('g', { transform: 'translate(5 3) rotate(9)', class: 'hull-part' })).appendChild(
    path(HULL_FRONT, fill, 'rust', dash),
  );
  const debris = svgEl('g', { class: 'debris' });
  debris.appendChild(path('M -14 -14 L -9 -13 L -12 -10 Z', 'rust', 'none', { class: 'debris-piece' }));
  debris.appendChild(path('M 6 12 L 12 13 L 8 16 Z', 'rust', 'none', { class: 'debris-piece' }));
  debris.appendChild(path('M 20 -9 L 24 -7 L 19 -5 Z', 'rust', 'none', { class: 'debris-piece' }));
  g.appendChild(debris);
  if (!presumed) {
    const buoy = svgEl('g', { class: 'buoy' });
    buoy.appendChild(svgEl('circle', { cx: '-14', cy: '-20', r: '9', style: paint('spectre', 'none', 0), 'fill-opacity': '0.3', class: 'buoy-glow' }));
    buoy.appendChild(svgEl('rect', { x: '-19', y: '-23', width: '10', height: '6', rx: '1', style: paint('panel', 'spectre', 1.5), class: 'buoy-plate' }));
    g.appendChild(buoy);
  }
  return g;
}

function probeArt(): SVGGElement {
  const g = svgEl('g');
  g.appendChild(circle(0, 0, 12, 'none', 'muted', { class: 'probe-body' }));
  g.appendChild(path('M -12 0 L -22 0 M 12 0 L 22 0 M 0 -12 L 0 -20', 'none', 'muted', { class: 'probe-antenna' }));
  g.appendChild(
    svgEl(
      'text',
      { x: '0', y: '5', 'text-anchor': 'middle', 'font-size': '16', class: 'probe-mark', style: 'fill:var(--muted)' },
      '?',
    ),
  );
  return g;
}

function artFor(pkg: ScoredPackage, kind: ShapeKind): SVGGElement {
  switch (kind) {
    case 'ship':
      return aliveArt();
    case 'hull':
      return adriftArt(pkg.entry.name);
    case 'wreck':
      return wreckArt(false);
    case 'wreck-presumed':
      return wreckArt(true);
    default:
      return probeArt();
  }
}

/**
 * Contamination overlay: `--hazard` rings (the count is core's `ringCount`: 0, 1, 2 or 3), a round
 * badge holding the advisory count, and the text label ("1 advisory", "3 advisories") (Requirements 7.8, 7.9).
 * The mapping from advisories to rings lives only in core; nothing here repeats its thresholds.
 * The group is decorative for assistive technology: `describe()` already states the advisories.
 */
export function buildContamination(pkg: ScoredPackage, obj: SceneObject): SVGGElement {
  const s = obj.scale;
  const cy = -10 * s;
  const g = svgEl('g', { class: 'contamination', 'aria-hidden': 'true' });
  for (let i = 0; i < pkg.ringCount; i++) {
    const r = (RING_BASE_RADIUS + i * RING_STEP) * s;
    g.appendChild(
      svgEl('circle', {
        cx: '0',
        cy: cy.toFixed(2),
        r: r.toFixed(2),
        class: 'contamination-ring',
        style: `fill:none;stroke:${tok('hazard')};stroke-width:1.5`,
      }),
    );
  }
  const n = pkg.advisoryCount;
  const bx = BADGE_OFFSET * s;
  const by = cy - 28 * s;
  const k = obj.labelScale;
  const badge = svgEl('g', { class: 'contamination-badge', transform: `translate(${bx.toFixed(2)} ${by.toFixed(2)})` });
  badge.appendChild(svgEl('circle', { r: String(BADGE_RADIUS * k), style: paint('panel', 'hazard', 1.5), class: 'badge-disc' }));
  badge.appendChild(
    svgEl('text', { y: String(4.5 * k), 'text-anchor': 'middle', 'font-size': String(LABEL_SIZE * k), class: 'badge-count', style: 'fill:var(--hazard)' }, String(n)),
  );
  g.appendChild(badge);
  const advisory = labelPlan(pkg, obj).find((l) => l.kind === 'advisory');
  if (advisory) {
    g.appendChild(
      svgEl(
        'text',
        { y: String(advisory.y), 'text-anchor': 'middle', 'font-size': String(LABEL_SIZE * k), class: 'contamination-label ship-label', style: 'fill:var(--hazard)' },
        advisory.text,
      ),
    );
  }
  return g;
}

/**
 * The object group for one package. The overlay slot (`.ship-overlay`) holds the contamination
 * overlay for contaminated packages and is empty otherwise.
 */
export function buildShip(pkg: ScoredPackage, obj: SceneObject): SVGGElement {
  const name = pkg.entry.name;
  const kind = shapeKind(pkg);
  const compact = obj.scale < 1;
  const description = describe(pkg);

  const g = svgEl('g', {
    role: 'button',
    tabindex: '0',
    class: `scene-object state-${pkg.state}${compact ? ' is-compact' : ''}`,
    'data-package': name,
    'data-state': pkg.state,
    'data-band': obj.bandId,
    'data-shape': kind,
    'aria-label': description,
    transform: `translate(${obj.x.toFixed(2)} ${obj.y.toFixed(2)})`,
  });
  g.appendChild(svgEl('title', {}, description));

  for (const line of labelPlan(pkg, obj)) {
    if (line.kind === 'advisory') continue; // drawn by the contamination overlay
    const isName = line.kind === 'name';
    g.appendChild(
      svgEl(
        'text',
        {
          y: String(line.y),
          'text-anchor': 'middle',
          'font-size': String(LABEL_SIZE * obj.labelScale),
          class: `${isName ? 'ship-name' : 'ship-release'} ship-label`,
          style: `fill:var(--${isName ? 'text' : 'muted'})`,
        },
        line.text,
      ),
    );
  }

  const hit = Math.max(OBJECT_SIZE * obj.scale, MIN_HIT);
  g.appendChild(
    svgEl('rect', {
      x: String(-hit / 2),
      y: String(-hit / 2),
      width: String(hit),
      height: String(hit),
      class: 'hit',
      style: 'fill:none',
    }),
  );

  const art = artFor(pkg, kind);
  art.setAttribute('class', `ship-art shape-${kind}`);
  art.setAttribute('data-shape', kind);
  const s = obj.scale;
  art.setAttribute('transform', `translate(0 ${(-10 * s).toFixed(2)}) scale(${s})`);
  g.appendChild(art);

  const overlay = svgEl('g', { class: 'ship-overlay', 'data-overlay': 'rings' });
  if (pkg.contaminated) overlay.appendChild(buildContamination(pkg, obj));
  g.appendChild(overlay);
  return g;
}
