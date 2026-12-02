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
}

export interface LayoutResult {
  width: number;
  height: number;
  bands: BandModel[];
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
/** Smallest row pitch at which the name, release and advisory lines (15 units apart) stay clear of the next row. */
export const LABEL_LINES_MIN_PITCH = 60;
/** Space kept below the last band so the labels of its last row stay inside the viewBox. */
const LABEL_RESERVE = 30;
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
 * maximum possible jitter magnitude, plus the edge margin. Slot pitch and region insets are
 * built from this so the ±jitter can never push an object outside its reserved cell or into
 * a neighbour's cell.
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

/**
 * Place the objects of one band inside its region on a grid sized so that every slot's
 * footprint (hit area + jitter + margin) fits without overlapping a neighbour, regardless
 * of how many objects land in the band (including all packages in a single band).
 */
function placeBand(
  objects: ScoredPackage[],
  region: { x: number; y: number; width: number; height: number },
  bandId: BandModel['id'],
): SceneObject[] {
  const n = objects.length;
  if (n === 0) return [];

  const scale: 1 | 0.57 = n > SHRINK_THRESHOLD ? 0.57 : 1;
  const halfExtent = slotHalfExtent(scale);
  const pitch = halfExtent * 2;

  // Columns that fit the region width at this pitch, at least 1; grow rows to fit the rest.
  const maxCols = Math.max(1, Math.floor(region.width / pitch));
  const rowsFit = Math.max(1, Math.floor(region.height / pitch));
  const aspectCols = Math.ceil(Math.sqrt((n * region.width) / Math.max(region.height, 1)));
  // Use at least as many columns as needed for the rows to fit the region height.
  let cols = Math.max(1, Math.min(maxCols, Math.max(aspectCols, Math.ceil(n / rowsFit))));
  // Prefer wide columns that show every label in full, when the resulting rows still fit the region.
  if (scale === 1) {
    const colsFull = Math.floor(region.width / FULL_LABEL_PITCH);
    if (colsFull >= 1 && Math.ceil(n / colsFull) * pitch <= region.height) {
      cols = Math.min(colsFull, n);
    }
  }
  const rows = Math.ceil(n / cols);

  // If the region is too small for the natural pitch at `rows` rows, shrink the pitch to fit —
  // guarantees every slot is inside the region without overlap, however many objects landed here.
  // Columns spread over the region up to the full-label pitch, so labels get all the room there is.
  const colPitch = Math.min(Math.max(pitch, FULL_LABEL_PITCH), region.width / cols);
  const rowPitch = Math.min(pitch, region.height / Math.max(rows, 1));
  const cellHalfExtent = Math.min(halfExtent, colPitch / 2, rowPitch / 2);
  const safeJitter = Math.min(JITTER_MAX, Math.max(0, cellHalfExtent - MIN_HIT_AREA / 2 - EDGE_MARGIN));

  const labelChars = Math.max(0, Math.floor((colPitch - LABEL_GAP) / LABEL_CHAR_WIDTH));
  const labelLines: 1 | 3 = rowPitch >= LABEL_LINES_MIN_PITCH ? 3 : 1;

  const result: SceneObject[] = [];
  for (let i = 0; i < n; i++) {
    const pkg = objects[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = region.x + (col + 0.5) * colPitch;
    const cy = region.y + (row + 0.5) * rowPitch;
    const rawJitter = jitterOf(pkg.entry.name);
    const jitter = Math.sign(rawJitter) * Math.min(Math.abs(rawJitter), safeJitter);
    result.push({ pkg, bandId, x: cx + jitter, y: cy, scale, labelChars, labelLines });
  }
  return result;
}

/** Fixed band regions for the wide (1600x900) viewBox, inside the left label gutter. */
function wideRegions(bandCounts: Record<BandModel['id'], number>): Record<BandModel['id'], { x: number; y: number; width: number; height: number }> {
  const width = 1600;
  const totalHeight = 900 - LABEL_RESERVE;
  const gutter = WIDE_GUTTER;
  const usableWidth = width - gutter;
  // Default heights: formation, adrift and no-signal even; graveyard (wreck) gets the most
  // space, sitting just above the planet arc (design-system.md, Requirement 8.3).
  const defaults: Record<BandModel['id'], number> = { formation: 160, adrift: 160, graveyard: 440, nosignal: 140 };

  // Height each band needs for its objects at their size, so a crowded band is given room.
  const need = {} as Record<BandModel['id'], number>;
  for (const band of BAND_ORDER) {
    const n = bandCounts[band.id];
    const pitch = slotHalfExtent(n > SHRINK_THRESHOLD ? 0.57 : 1) * 2;
    const cols = Math.max(1, Math.floor(usableWidth / pitch));
    const rows = n === 0 ? 0 : Math.ceil(n / cols);
    need[band.id] = rows * pitch;
  }
  const heights = {} as Record<BandModel['id'], number>;
  let sum = 0;
  for (const band of BAND_ORDER) {
    heights[band.id] = Math.max(MIN_WIDE_BAND, need[band.id]);
    sum += heights[band.id];
  }
  if (sum <= totalHeight) {
    // Hand the spare height out in proportion to the default heights.
    const spare = totalHeight - sum;
    const defaultSum = BAND_ORDER.reduce((s, b) => s + defaults[b.id], 0);
    for (const band of BAND_ORDER) heights[band.id] += (spare * defaults[band.id]) / defaultSum;
  } else {
    for (const band of BAND_ORDER) heights[band.id] = (heights[band.id] * totalHeight) / sum;
  }

  const regions = {} as Record<BandModel['id'], { x: number; y: number; width: number; height: number }>;
  let y = 0;
  for (const band of BAND_ORDER) {
    regions[band.id] = { x: gutter, y, width: usableWidth, height: heights[band.id] };
    y += heights[band.id];
  }
  return regions;
}

/** Smallest height of a wide band, so empty bands keep their label readable. */
const MIN_WIDE_BAND = 100;

/** Narrow (390 px wide) stacked labelled grids; height per band grows with its object count. */
function narrowLayout(bandCounts: Record<BandModel['id'], number>): {
  height: number;
  regions: Record<BandModel['id'], { x: number; y: number; width: number; height: number }>;
} {
  const width = 390;
  const gutter = NARROW_GUTTER;
  const usableWidth = width - gutter;
  const minBandHeight = 120;

  const regions = {} as Record<BandModel['id'], { x: number; y: number; width: number; height: number }>;
  let y = 0;
  for (const band of BAND_ORDER) {
    const n = bandCounts[band.id];
    const scale: 1 | 0.57 = n > SHRINK_THRESHOLD ? 0.57 : 1;
    const pitch = slotHalfExtent(scale) * 2;
    // Bands that show labels get columns wide enough for full labels; the height grows with the rows.
    const cols = Math.max(1, Math.floor(usableWidth / (scale === 1 ? FULL_LABEL_PITCH : pitch)));
    const rows = n === 0 ? 1 : Math.ceil(n / cols);
    const height = Math.max(minBandHeight, rows * pitch + EDGE_MARGIN * 2);
    regions[band.id] = { x: gutter, y, width: usableWidth, height };
    y += height;
  }
  return { height: y + LABEL_RESERVE, regions };
}

/**
 * Deterministic, physics-free scene layout: orders each band's packages (contaminated
 * first, then alphabetical), assigns a grid slot per object sized from the band's object
 * count, and nudges each slot by a small bounded offset derived from a checksum of the
 * package name. No two objects overlap and every object (including its jitter) stays
 * fully inside the returned viewBox.
 */
export function layout(result: AuditResult, variant: LayoutVariant = 'wide'): LayoutResult {
  const byBand = new Map<BandModel['id'], ScoredPackage[]>();
  for (const band of BAND_ORDER) byBand.set(band.id, []);
  for (const pkg of result.packages) {
    const id = bandOf(pkg.state);
    byBand.get(id)!.push(pkg);
  }
  for (const [id, pkgs] of byBand) byBand.set(id, objectOrder(pkgs));

  const counts: Record<BandModel['id'], number> = {
    formation: byBand.get('formation')!.length,
    adrift: byBand.get('adrift')!.length,
    graveyard: byBand.get('graveyard')!.length,
    nosignal: byBand.get('nosignal')!.length,
  };

  let width: number;
  let height: number;
  let regions: Record<BandModel['id'], { x: number; y: number; width: number; height: number }>;
  if (variant === 'wide') {
    width = 1600;
    height = 900;
    regions = wideRegions(counts);
  } else {
    const narrow = narrowLayout(counts);
    width = 390;
    height = narrow.height;
    regions = narrow.regions;
  }

  const bands: BandModel[] = BAND_ORDER.map((b) => {
    const pkgs = byBand.get(b.id)!;
    const region = regions[b.id];
    const objects = placeBand(pkgs, region, b.id);
    return { id: b.id, label: b.label, count: pkgs.length, objects, region };
  });

  return { width, height, bands };
}
