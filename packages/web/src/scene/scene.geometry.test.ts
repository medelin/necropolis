// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mountApp } from '../app';
import { LABEL_GAP_Y, objectExtent, layout } from './layout';
import type { LayoutVariant } from './layout';
import { buildScene } from './scene';
import { result, sampleLike } from './test-data';

const STYLES = resolve(__dirname, '../../styles');
const css = (f: string) => readFileSync(resolve(STYLES, f), 'utf8');
const ALL_CSS = ['base.css', 'layout.css', 'scene.css'].map(css).join('\n');

const translate = (g: Element): { x: number; y: number } => {
  const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(g.getAttribute('transform') ?? '');
  return { x: Number(m![1]), y: Number(m![2]) };
};

describe.each(['wide', 'narrow'] as LayoutVariant[])('produced SVG geometry (%s)', (variant) => {
  const data = sampleLike();
  const svg = buildScene(data, variant);
  const [, , vbW, vbH] = svg.getAttribute('viewBox')!.split(' ').map(Number);

  it('label text starts below the largest contamination ring of its object', () => {
    for (const g of svg.querySelectorAll('.scene-object')) {
      const { y } = translate(g);
      const rings = [...g.querySelectorAll('.contamination-ring')];
      const ringBottom = Math.max(
        -Infinity,
        ...rings.map((r) => y + Number(r.getAttribute('cy')) + Number(r.getAttribute('r')) + 0.75),
      );
      const labels = [...g.querySelectorAll('text.ship-label')];
      expect(labels.length).toBeGreaterThan(0);
      for (const t of labels) {
        const capTop = y + Number(t.getAttribute('y')) - 13;
        if (rings.length) expect(capTop).toBeGreaterThanOrEqual(ringBottom + LABEL_GAP_Y - 1e-6);
        expect(capTop).toBeGreaterThanOrEqual(y + 28 + LABEL_GAP_Y - 1e-6); // below the hull's hit box
      }
    }
  });

  it('badge, rings and labels of every object lie inside the viewBox and the object band', () => {
    const model = layout(data, variant);
    for (const band of model.bands) {
      const group = svg.querySelector(`.band-${band.id}`)!;
      for (const g of group.querySelectorAll('.scene-object')) {
        const { y } = translate(g);
        const badge = g.querySelector('.contamination-badge');
        if (badge) {
          const by = translate(badge).y + y; // badge transform is relative to the object
          expect(by - 10.75).toBeGreaterThanOrEqual(band.region.y + 16 - 1e-6);
        }
        for (const t of g.querySelectorAll('text.ship-label')) {
          expect(y + Number(t.getAttribute('y')) + 2).toBeLessThanOrEqual(band.region.y + band.region.height + 1e-6);
          expect(y + Number(t.getAttribute('y')) + 2).toBeLessThanOrEqual(vbH);
        }
      }
    }
    expect(vbW).toBe(variant === 'wide' ? 1600 : 390);
  });

  it('the scene element fits the content width (no fixed pixel width)', () => {
    expect(svg.getAttribute('width')).toBe('100%');
    expect(svg.hasAttribute('height')).toBe(false);
  });
});

describe('CSS: scene fits the content width, no horizontal scroll', () => {
  it('svg.scene is capped at its container and border-box; page never scrolls sideways', () => {
    const scene = /(?:^|\n)svg\.scene\s*{[^}]*}/.exec(css('scene.css'))![0];
    expect(scene).toMatch(/max-width:\s*100%/);
    expect(scene).toMatch(/box-sizing:\s*border-box/);
    expect(ALL_CSS).toMatch(/html\s*{\s*overflow-x:\s*hidden/);
    expect(ALL_CSS).toMatch(/main,[^{]*#scene[^{]*{[^}]*min-width:\s*0/);
    expect(ALL_CSS).not.toMatch(/(?:^|\n)\s*(?:main|#scene|#view|svg\.scene)[^{]*{[^}]*\bwidth:\s*\d+(px|vw)/);
  });
});

describe('input area', () => {
  it('has the paste label above a 4-row text area, grouped with the sample link', () => {
    document.body.replaceChildren();
    const root = document.createElement('main');
    document.body.appendChild(root);
    mountApp(root, { sample: async () => result([]) });
    const panel = root.querySelector('#controls')!;
    const kids = [...panel.children];
    const label = panel.querySelector('label[for="manifest-text"]')!;
    const area = panel.querySelector('textarea')!;
    expect(area.getAttribute('rows')).toBe('4');
    expect(kids.indexOf(label)).toBeLessThan(kids.indexOf(area));
    expect(kids.some((k) => k.querySelector('#try-sample'))).toBe(true);
    expect(panel.className).toContain('input-panel');
    const rule = /\.input-panel\s*{[^}]*}/.exec(css('layout.css'))![0];
    expect(rule).toMatch(/flex-direction:\s*column/);
    expect(css('layout.css')).toMatch(/\.input-panel label\s*{\s*display:\s*block/);
  });
});

/** Viewports of the owner feedback (2 Dec, 15:00) and the narrow 390 px phone. */
const VIEWPORTS: Array<[number, number]> = [[1366, 768], [1440, 900], [1920, 1080], [390, 800]];
const MAIN_PAD = 16; // main padding: 1rem (0.75rem under 640 px, see layout.css)
const NARROW_PAD = 12;
const SCENE_BORDER = 1;

describe.each(VIEWPORTS)('viewport %i x %i: nothing is clipped or overlapped', (vw) => {
  const variant: LayoutVariant = vw <= 640 ? 'narrow' : 'wide';
  const pad = vw <= 640 ? NARROW_PAD : MAIN_PAD;
  const lay = layout(sampleLike(), variant);
  const contentW = vw - 2 * pad - 2 * SCENE_BORDER;
  const scale = contentW / lay.width; // preserveAspectRatio meet with height:auto: scale is width-driven
  const sceneH = lay.height * scale;

  it('bounding boxes of all scene objects stay inside the scene viewport', () => {
    for (const band of lay.bands)
      for (const o of band.objects) {
        const e = objectExtent(o.pkg, o.scale);
        expect((o.x + e.left) * scale).toBeGreaterThanOrEqual(0);
        expect((o.x + e.right) * scale).toBeLessThanOrEqual(contentW);
        expect((o.y + e.top) * scale).toBeGreaterThanOrEqual(BAND_TOP_CLEARANCE_PX);
        expect((o.y + e.bottom) * scale).toBeLessThanOrEqual(sceneH);
      }
  });

  it('the scene sits below header, summary and input block in document order, in normal flow', () => {
    document.body.replaceChildren();
    const root = document.createElement('main');
    document.body.appendChild(root);
    mountApp(root, { sample: async () => sampleLike() });
    const order = [...root.children].map((c) => c.id || c.tagName.toLowerCase());
    expect(order.indexOf('summary')).toBeLessThan(order.indexOf('controls'));
    expect(order.indexOf('controls')).toBeLessThan(order.indexOf('view'));
    // Header, summary, input block and scene take part in normal flow: no absolute, fixed, sticky or negative margin.
    for (const sel of ['header', '#summary', '#controls', '.input-panel', '#view', '#scene', 'svg.scene'])
      for (const m of ALL_CSS.matchAll(new RegExp(`(?:^|\\n)\\s*${sel.replace(/[.#]/g, '\\$&')}\\s*{([^}]*)}`, 'g'))) {
        expect(m[1]).not.toMatch(/position:\s*(absolute|fixed|sticky)/);
        expect(m[1]).not.toMatch(/margin[^:]*:\s*-/);
      }
    expect(ALL_CSS).toMatch(/#view\s*{\s*margin-top:\s*1rem/);
  });

  it('first row sits clearly below the top edge of the first band', () => {
    const first = lay.bands.flatMap((b) => b.objects).reduce((m, o) => Math.min(m, (o.y + objectExtent(o.pkg, o.scale).top) * scale), Infinity);
    expect(first - lay.bands[0].region.y * scale).toBeGreaterThanOrEqual(10);
  });
});

/** Distance kept between the scene top and the topmost extent: band padding plus the scene padding. */
const BAND_TOP_CLEARANCE_PX = 8;
