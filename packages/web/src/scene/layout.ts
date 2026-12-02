// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult, ScoredPackage, State } from '@necropolis/core';

/** Layout variant: 'wide' is the 1600x900 desktop scene, 'narrow' stacks bands as labelled grids. */
export type LayoutVariant = 'wide' | 'narrow';

export interface BandModel {
  id: 'formation' | 'adrift' | 'graveyard' | 'nosignal';
  label: string;
  count: number;
  objects: SceneObject[];
  /** Band region in the variant's viewBox coordinates, excluding the label gutter. */
  region: { x: number; y: number; width: number; height: number };
}

export interface SceneObject {
  pkg: ScoredPackage;
  bandId: BandModel['id'];
  x: number; // centre, viewBox coordinates
  y: number; // centre, viewBox coordinates
  scale: 1 | 0.57; // 56px default (1), 32px (0.57) when the band holds more than 60 objects
  /**
   * Widest visible label line, in characters, that fits this slot without touching the labels of
   * its row neighbours (slot pitch minus `LABEL_GAP`, divided by `LABEL_CHAR_WIDTH`). Ignored for
   * compact objects (scale below 1), whose labels show only on focus or hover.
   */
  labelChars: number;
  /** 3 when the row pitch leaves room for the name, release and advisory lines; otherwise 1 (name only). */
  labelLines: 1 | 3;
  /**
   * Top of the label block relative to the object centre: the band's largest extent bottom (largest
   * ring included) plus `LABEL_GAP_Y`. Shared by the whole band, so labels of a row line up.
   */
  labelTop: number;
  /**
   * Label size factor: labels are drawn at `13 * labelScale` units and every label metric scales with
   * it, so a scene shown below its 1600-unit width still renders labels at 13 CSS px or more.
   */
  labelScale: number;
}

export interface LayoutResult {
  width: number;
  height: number;
  bands: BandModel[];
  /** Label size factor the layout was computed for (1 = 13-unit labels). */
  labelScale: number;
}

const BAND_ORDER: Array<{ id: BandModel['id']; label: string; state: State }> = [
  { id: 'formation', label: 'In formation', state: 'alive' },
  { id: 'adrift', label: 'Adrift', state: 'adrift' },
  { id: 'graveyard', label: 'Wreck', state: 'wreck' },
  { id: 'nosignal', label: 'No signal', state: 'unknown' },
];

/** Default object size (56 px) and shrunk size (32 px) used above 60 objects in a band. */
const BASE_SIZE = 56;
const SMALL_SIZE = 32;
/** Objects in a band above this count shrink to SMALL_SIZE (Requirement 9.7, design-system.md). */
const SHRINK_THRESHOLD = 60;
/** Minimum hit area side length (Requirement 9.6). */
const MIN_HIT_AREA = 44;
/** Left gutter reserved for band labels so no object overlaps a label. */
const WIDE_GUTTER = 140;
const NARROW_GUTTER = 72;
/**
 * Estimated advance of one label character in viewBox units. Labels are 13-unit IBM Plex Mono
 * (advance 0.6 em = 7.8 units); 8 is the deterministic, slightly generous estimate used by the
 * layout and by the label-overlap property test. No text measuring happens at runtime.
 */
export const LABEL_CHAR_WIDTH = 8;
/** Horizontal clearance kept between two labels of one row: covers the 2 x 3 unit jitter plus 2. */
export const LABEL_GAP = 8;
/** Longest label line ("silent since 2021", "last release 2015") in characters. */
export const LABEL_MAX_CHARS = 17;
/** Column pitch that shows every label line in full. */
export const FULL_LABEL_PITCH = LABEL_MAX_CHARS * LABEL_CHAR_WIDTH + LABEL_GAP;
/** Column pitch that shows every label line in full at label factor `k`. */
const fullPitchFor = (k: number): number => FULL_LABEL_PITCH * k;
/** Smallest row pitch at which the name, release and advisory lines (15 units apart) stay clear of the next row. */
export const LABEL_LINES_MIN_PITCH = 60;
/**
 * Largest label factor in use. The wide scene is 1600 units wide; at 1280 px it renders at 0.8, so a
 * factor of 1600 / 1280 keeps the smallest label at 13 CSS px from 1280 px up (Requirement 7.14).
 */
export const MAX_LABEL_SCALE = 1.25;
/** Width of the wide ViewBox (Requirement 7.1). */
export const WIDE_WIDTH = 1600;

/**
 * Label factor for a scene rendered at `containerWidth` CSS px: the inverse of the render scale
 * (container width / ViewBox width), rounded up to 0.05 so the rendered size never drops under 13 px,
 * and at least 1. Only the wide variant scales; 0, NaN or an unknown width gives 1.
 */
export function labelScaleFor(containerWidth: number, variant: LayoutVariant): number {
  if (variant !== 'wide' || !Number.isFinite(containerWidth) || containerWidth <= 0) return 1;
  const k = Math.ceil((WIDE_WIDTH / containerWidth) * 20 - 1e-9) / 20;
  return Math.min(MAX_LABEL_SCALE, Math.max(1, k));
}

// --- Planet arc ---------------------------------------------------------------------------------
/** Control-point rise of the planet arc; the curve peaks at half of it (quadratic curve). */
export const PLANET_RISE = 140;
/** Height of the curve's top above the bottom edge. */
export const PLANET_PEAK = PLANET_RISE / 2;
/** Clear space kept between the lowest band and the highest point of the arc (stroke and glow included). */
export const PLANET_CLEARANCE = 8;

/** Path data of the planet arc for a scene of `width` by `height` units. */
export function planetArcPath(width: number, height: number): string {
  return `M ${-width * 0.1} ${height} Q ${width / 2} ${height - PLANET_RISE} ${width * 1.1} ${height} Z`;
}

/** Height (y) of the arc's upper edge at horizontal position `x`; `height` outside the arc. */
export function planetArcY(width: number, height: number, x: number): number {
  const t = (x / width + 0.1) / 1.2; // x(t) is linear in t for this curve
  if (t <= 0 || t >= 1) return height;
  return height - 2 * PLANET_RISE * t * (1 - t);
}

/** Safety margin kept between a slot centre and the band region edge, and between slots. */
const EDGE_MARGIN = 4;

/**
 * FNV-1a-style 32-bit checksum of a string. Deterministic, pure, no collisions needed —
 * only used as a small bounded offset for jitter and rotation, never for identity.
 */
export function checksum(name: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  // Unsigned 32-bit value.
  return hash >>> 0;
}

/** Weight order: contaminated packages first, then alphabetical by name. */
export function objectOrder(packages: ScoredPackage[]): ScoredPackage[] {
  return [...packages].sort((a, b) => {
    if (a.contaminated !== b.contaminated) return a.contaminated ? -1 : 1;
    return a.entry.name.localeCompare(b.entry.name);
  });
}

function bandOf(state: State): BandModel['id'] {
  const found = BAND_ORDER.find((b) => b.state === state);
  // State is a closed union matching BAND_ORDER exactly; this is unreachable but keeps TS honest.
  return found ? found.id : 'nosignal';
}

/**
 * Half-extent (in viewBox units) of a slot's effective footprint: half the hit area plus the
 * maximum possible jitter magnitude, plus the edge margin. Column pitch is built from this so the
 * jitter can never push an object into a neighbour's cell.
 */
function slotHalfExtent(scale: 1 | 0.57): number {
  const objectSize = scale === 1 ? BASE_SIZE : SMALL_SIZE;
  const hitArea = Math.max(objectSize, MIN_HIT_AREA);
  return hitArea / 2 + JITTER_MAX + EDGE_MARGIN;
}

/** Maximum absolute jitter applied to a slot centre, in viewBox units (small, per design-system.md). */
const JITTER_MAX = 3;

/** Deterministic signed jitter in [-JITTER_MAX, JITTER_MAX], derived from the package name. */
function jitterOf(name: string): number {
  const span = JITTER_MAX * 2 + 1; // 7 possible values: -3..3
  return (checksum(name) % span) - JITTER_MAX;
}

// --- Object extent ------------------------------------------------------------------------------
/** Contamination ring geometry (shared with shapes.ts): radius of ring 1, growth per ring, badge. */
export const RING_BASE_RADIUS = 30;
export const RING_STEP = 5;
export const BADGE_OFFSET = 28;
export const BADGE_RADIUS = 10;
/** Half the stroke width of the widest outline, added to every drawn extent. */
const STROKE_PAD = 0.75;

/** Box relative to the object centre, in viewBox units (y grows downwards). */
export interface Extent {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Full drawn extent of one object, relative to its centre: art (hull, engine glow, debris, buoy
 * plate), hit area, the largest contamination ring and the advisory badge. The label block is not
 * part of it; it starts below `extent.bottom` (see `LABEL_GAP_Y`).
 */
export function objectExtent(pkg: ScoredPackage, scale: 1 | 0.57, labelScale = 1): Extent {
  const s = scale;
  const hit = Math.max(BASE_SIZE * s, MIN_HIT_AREA) / 2;
  // Art lives in a box of x -34..26, y -39..11 (at scale 1): engine glow, buoy glow, rotated hull.
  const e: Extent = {
    left: Math.min(-hit, -34 * s),
    right: Math.max(hit, 26 * s),
    top: Math.min(-hit, -39 * s),
    bottom: Math.max(hit, 11 * s),
  };
  if (pkg.contaminated) {
    const cy = -10 * s;
    if (pkg.ringCount > 0) {
      const r = (RING_BASE_RADIUS + (pkg.ringCount - 1) * RING_STEP) * s + STROKE_PAD;
      e.left = Math.min(e.left, -r);
      e.right = Math.max(e.right, r);
      e.top = Math.min(e.top, cy - r);
      e.bottom = Math.max(e.bottom, cy + r);
    }
    const bx = BADGE_OFFSET * s;
    const by = cy - 28 * s;
    const br = BADGE_RADIUS * labelScale + STROKE_PAD;
    e.left = Math.min(e.left, bx - br);
    e.right = Math.max(e.right, bx + br);
    e.top = Math.min(e.top, by - br);
  }
  return e;
}

// --- Vertical metrics ---------------------------------------------------------------------------
/** Height of one label line (box from cap line to just below the baseline). */
export const LABEL_LINE_STEP = 15;
/** Clear space between the object's extent (largest ring included) and the label block. */
export const LABEL_GAP_Y = 6;
/** Clear space between one row's label block and the next row's extent. */
export const ROW_GAP = 8;
/** Space between a band's top edge and the extent of its first row. */
export const BAND_PAD_TOP = 16;
/** Space between the last row and the band's bottom edge. */
export const BAND_PAD_BOTTOM = 8;
/** Space above the first band, inside the viewBox. */
export const SCENE_PAD_TOP = 8;
/** Space below the last band: the planet arc's peak plus its clearance, so no band touches the arc. */
export const SCENE_PAD_BOTTOM = PLANET_PEAK + PLANET_CLEARANCE;
/** Smallest height of a band that holds objects, and of an empty band (label and counter only). */
const MIN_BAND = 110;
const MIN_EMPTY_BAND = 60;
/** Wide viewBox height when the content is smaller (Requirement 7.1); it grows only when the content needs more. */
export const WIDE_BASE_HEIGHT = 900;
/** Above this total height the wide scene packs bands of more than two rows densely (name-only labels). */
const FULL_MODE_MAX_HEIGHT = 1500;
/** Share of spare wide height per band; the Wreck band (graveyard orbit) is the main band. */
const SPARE_WEIGHT: Record<BandModel['id'], number> = { formation: 1, adrift: 1, graveyard: 4, nosignal: 1 };

interface BandPlan {
  scale: 1 | 0.57;
  cols: number;
  rows: number;
  colPitch: number;
  labelChars: number;
  labelLines: 1 | 3;
  up: number; // largest extent above the object centre
  down: number; // largest extent below the object centre
  rowMin: number; // smallest row pitch: extent + label block + gap
  tail: number; // extra space under the last row for labels of compact objects (shown on focus)
  need: number; // smallest band height
}

function planBand(pkgs: ScoredPackage[], width: number, full: boolean, k: number): BandPlan {
  const n = pkgs.length;
  const scale: 1 | 0.57 = n > SHRINK_THRESHOLD ? 0.57 : 1;
  if (n === 0) {
    return { scale, cols: 1, rows: 0, colPitch: width, labelChars: 0, labelLines: 1, up: 0, down: 0, rowMin: 0, tail: 0, need: MIN_EMPTY_BAND };
  }
  let up = 0;
  let down = 0;
  let halfWidth = 0;
  for (const p of pkgs) {
    const e = objectExtent(p, scale, k);
    up = Math.max(up, -e.top);
    down = Math.max(down, e.bottom);
    halfWidth = Math.max(halfWidth, -e.left, e.right);
  }
  // A column is wide enough for the widest extent (largest ring) plus jitter, so neighbours never touch.
  const pitch = Math.max(slotHalfExtent(scale) * 2, 2 * halfWidth + 2 * JITTER_MAX + 2);
  const colsMax = Math.max(1, Math.floor(width / (scale === 1 && full ? fullPitchFor(k) : pitch)));
  const cols = Math.min(colsMax, n);
  const rows = Math.ceil(n / cols);
  const colPitch = Math.min(Math.max(pitch, fullPitchFor(k)), width / cols);
  const labelChars = Math.max(0, Math.floor((colPitch - LABEL_GAP * k) / (LABEL_CHAR_WIDTH * k)));
  const labelLines: 1 | 3 = scale === 1 && full ? 3 : 1;
  const compact = scale < 1;
  const lineCount = labelLines === 3 ? (pkgs.some((p) => p.contaminated) ? 3 : 2) : 1;
  const block = compact ? 0 : LABEL_GAP_Y + lineCount * LABEL_LINE_STEP * k;
  const rowMin = up + down + block + ROW_GAP;
  const tail = compact ? LABEL_GAP_Y + 3 * LABEL_LINE_STEP * k : 0;
  const need = Math.max(MIN_BAND, BAND_PAD_TOP + rows * rowMin + tail + BAND_PAD_BOTTOM);
  return { scale, cols, rows, colPitch, labelChars, labelLines, up, down, rowMin, tail, need };
}

/**
 * Place the objects of one band inside its region. Rows are spread over the band height: the row
 * pitch is the smallest pitch that fits extent + label block + gap, plus an equal share of the
 * spare height.
 */
function placeBand(
  objects: ScoredPackage[],
  region: { x: number; y: number; width: number; height: number },
  bandId: BandModel['id'],
  plan: BandPlan,
  k: number,
): SceneObject[] {
  const n = objects.length;
  if (n === 0) return [];
  const { scale, cols, rows, colPitch, labelChars, labelLines, up, down, rowMin, tail } = plan;
  const usable = region.height - BAND_PAD_TOP - BAND_PAD_BOTTOM - tail;
  const rowPitch = Math.max(rowMin, usable / rows);
  const slack = rowPitch - rowMin;
  const labelTop = down + LABEL_GAP_Y;
  const safeJitter = Math.min(JITTER_MAX, Math.max(0, colPitch / 2 - MIN_HIT_AREA / 2 - EDGE_MARGIN));

  const result: SceneObject[] = [];
  for (let i = 0; i < n; i++) {
    const pkg = objects[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = region.x + (col + 0.5) * colPitch;
    const cy = region.y + BAND_PAD_TOP + row * rowPitch + slack / 2 + up;
    const rawJitter = jitterOf(pkg.entry.name);
    const jitter = Math.sign(rawJitter) * Math.min(Math.abs(rawJitter), safeJitter);
    result.push({ pkg, bandId, x: cx + jitter, y: cy, scale, labelChars, labelLines, labelTop, labelScale: k });
  }
  return result;
}

type Region = { x: number; y: number; width: number; height: number };

function planAll(
  byBand: Map<BandModel['id'], ScoredPackage[]>,
  width: number,
  forceFull: boolean,
  k: number,
): Record<BandModel['id'], BandPlan> {
  const plans = {} as Record<BandModel['id'], BandPlan>;
  for (const b of BAND_ORDER) {
    const pkgs = byBand.get(b.id)!;
    const fullPlan = planBand(pkgs, width, true, k);
    plans[b.id] = forceFull || fullPlan.rows <= 2 ? fullPlan : planBand(pkgs, width, false, k);
  }
  return plans;
}

/**
 * Deterministic, physics-free scene layout: orders each band's packages (contaminated
 * first, then alphabetical), assigns a grid slot per object sized from the band's object
 * count, and nudges each slot by a small bounded offset derived from a checksum of the
 * package name. No two objects overlap and every object (including its jitter) stays
 * fully inside the returned viewBox.
 */
export function layout(result: AuditResult, variant: LayoutVariant = 'wide', labelScale = 1): LayoutResult {
  const k = Math.max(1, labelScale);
  const byBand = new Map<BandModel['id'], ScoredPackage[]>();
  for (const band of BAND_ORDER) byBand.set(band.id, []);
  for (const pkg of result.packages) {
    const id = bandOf(pkg.state);
    byBand.get(id)!.push(pkg);
  }
  for (const [id, pkgs] of byBand) byBand.set(id, objectOrder(pkgs));

  const wide = variant === 'wide';
  const width = wide ? WIDE_WIDTH : 390;
  const usableWidth = width - (wide ? WIDE_GUTTER : NARROW_GUTTER);
  const gutter = wide ? WIDE_GUTTER : NARROW_GUTTER;

  let plans = planAll(byBand, usableWidth, !wide, k);
  let total = SCENE_PAD_TOP + BAND_ORDER.reduce((sum, b) => sum + plans[b.id].need, 0) + SCENE_PAD_BOTTOM;
  if (wide && total > FULL_MODE_MAX_HEIGHT) {
    plans = planAll(byBand, usableWidth, false, k);
    total = SCENE_PAD_TOP + BAND_ORDER.reduce((sum, b) => sum + plans[b.id].need, 0) + SCENE_PAD_BOTTOM;
  }

  const heights = {} as Record<BandModel['id'], number>;
  for (const b of BAND_ORDER) heights[b.id] = plans[b.id].need;
  let height = total;
  if (wide && total < WIDE_BASE_HEIGHT) {
    // Hand the spare height to the bands that hold objects, most of it to the graveyard orbit.
    const weight = (id: BandModel['id']) => SPARE_WEIGHT[id] * (byBand.get(id)!.length > 0 ? 1 : 0.15);
    const weightSum = BAND_ORDER.reduce((sum, b) => sum + weight(b.id), 0);
    const spare = WIDE_BASE_HEIGHT - total;
    for (const b of BAND_ORDER) heights[b.id] += (spare * weight(b.id)) / weightSum;
    height = WIDE_BASE_HEIGHT;
  }

  let y = SCENE_PAD_TOP;
  const bands: BandModel[] = BAND_ORDER.map((b) => {
    const pkgs = byBand.get(b.id)!;
    const region: Region = { x: gutter, y, width: usableWidth, height: heights[b.id] };
    y += heights[b.id];
    const objects = placeBand(pkgs, region, b.id, plans[b.id], k);
    return { id: b.id, label: b.label, count: pkgs.length, objects, region };
  });

  return { width, height, bands, labelScale: k };
}
