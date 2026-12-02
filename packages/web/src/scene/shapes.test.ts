// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import type { ScoredPackage } from '@necropolis/core';
import { buildShip, driftAngle } from './shapes';
import type { SceneObject } from './layout';

const TOKENS = new Set([
  'void', 'panel', 'nebula', 'line', 'text', 'muted', 'hull', 'running', 'engine', 'drift', 'rust', 'hazard', 'spectre',
]);

function make(name: string, over: Partial<ScoredPackage>): ScoredPackage {
  return {
    entry: { name, ecosystem: 'npm' },
    state: 'alive',
    contaminated: false,
    ringCount: 0,
    advisoryCount: 0,
    evidence: [],
    epitaph: '',
    ...over,
  } as ScoredPackage;
}

const ALIVE = make('alpha', { state: 'alive', lastPublishedAt: '2024-03-01T00:00:00Z' });
const ADRIFT = make('beta', { state: 'adrift', lastPublishedAt: '2021-05-01T00:00:00Z' });
const WRECK = make('nose', { state: 'wreck', wreckReason: 'deprecated', lastPublishedAt: '2015-06-02T00:00:00Z' });
const PRESUMED = make('gamma', { state: 'wreck', wreckReason: 'presumed', lastPublishedAt: '2012-01-01T00:00:00Z' });
const UNKNOWN = make('zeta', { state: 'unknown' });

function ship(pkg: ScoredPackage, scale: 1 | 0.57 = 1): SVGGElement {
  const obj: SceneObject = { pkg, bandId: 'formation', x: 10, y: 20, scale, labelChars: 17, labelLines: 3, labelTop: 34, labelScale: 1 };
  return buildShip(pkg, obj);
}

const labels = (g: Element) => [...g.querySelectorAll('.ship-label')].map((t) => t.textContent);

describe('buildShip', () => {
  it('draws a distinct shape and text label per state', () => {
    const shapes = [ALIVE, ADRIFT, WRECK, PRESUMED, UNKNOWN].map((p) => ship(p));
    const kinds = shapes.map((g) => g.getAttribute('data-shape'));
    expect(new Set(kinds).size).toBe(5);
    const signatures = shapes.map((g) => g.querySelector('.ship-art')!.innerHTML);
    expect(new Set(signatures).size).toBe(5);
    expect(labels(shapes[0])[1]).toBe('last release 2024');
    expect(labels(shapes[1])[1]).toBe('silent since 2021');
    expect(labels(shapes[2])[1]).toBe('last release 2015');
    expect(labels(shapes[3])[1]).toBe('presumed lost');
    expect(labels(shapes[4])[1]).toBe('no signal');
  });

  it('gives each state its own parts', () => {
    const count = (g: Element, sel: string) => g.querySelectorAll(sel).length;
    const alive = ship(ALIVE);
    expect(count(alive, '.running-light')).toBe(2);
    expect(count(alive, '.engine-glow')).toBe(1);
    const adrift = ship(ADRIFT);
    expect(count(adrift, '.running-light') + count(adrift, '.engine-glow') + count(adrift, '.engine')).toBe(0);
    const wreck = ship(WRECK);
    expect(count(wreck, '.hull-part')).toBe(2);
    expect(count(wreck, '.debris-piece')).toBe(3);
    expect(count(wreck, '.buoy-plate')).toBe(1);
    expect(wreck.querySelector('.buoy-glow')!.getAttribute('style')).toContain('var(--spectre)');
    expect(ship(UNKNOWN).querySelector('.probe-mark')!.textContent).toBe('?');
  });

  it('dashes the outline of presumed wrecks only', () => {
    expect(ship(PRESUMED).querySelectorAll('[stroke-dasharray]').length).toBeGreaterThan(0);
    expect(ship(WRECK).querySelectorAll('[stroke-dasharray]').length).toBe(0);
    expect(ship(ALIVE).querySelectorAll('[stroke-dasharray]').length).toBe(0);
  });

  it('rotates adrift hulls 20 to 35 degrees, deterministically', () => {
    for (const name of ['a', 'beta', 'left-pad', 'x'.repeat(40), 'ünï']) {
      const angle = driftAngle(name);
      expect(angle).toBeGreaterThanOrEqual(20);
      expect(angle).toBeLessThanOrEqual(35);
      expect(driftAngle(name)).toBe(angle);
    }
    const pkg = make('beta', { state: 'adrift' });
    const t1 = ship(pkg).querySelector('.drift-hull')!.getAttribute('transform');
    const t2 = ship(pkg).querySelector('.drift-hull')!.getAttribute('transform');
    expect(t1).toBe(t2);
    const deg = Number(/rotate\(([\d.]+)\)/.exec(t1!)![1]);
    expect(deg).toBe(driftAngle('beta'));
  });

  it('uses only design tokens for fill and stroke, and labels of at least 13', () => {
    for (const p of [ALIVE, ADRIFT, WRECK, PRESUMED, UNKNOWN]) {
      const g = ship(p);
      for (const node of g.querySelectorAll('[style]')) {
        const style = node.getAttribute('style')!;
        for (const m of style.matchAll(/(?:^|;)\s*(fill|stroke):\s*([^;]+)/g)) {
          const v = m[2].trim();
          if (v === 'none') continue;
          const t = /^var\(--([a-z]+)\)$/.exec(v);
          expect(t, `${p.state}: ${style}`).not.toBeNull();
          expect(TOKENS.has(t![1])).toBe(true);
        }
      }
      for (const node of g.querySelectorAll('[fill],[stroke]')) {
        expect(node.getAttribute('fill') ?? 'none').toBe('none');
      }
      for (const t of g.querySelectorAll('text')) {
        expect(Number(t.getAttribute('font-size'))).toBeGreaterThanOrEqual(13);
      }
    }
  });

  it('keeps the group a focusable button with the full name and description', () => {
    const g = ship(WRECK);
    expect(g.getAttribute('role')).toBe('button');
    expect(g.getAttribute('tabindex')).toBe('0');
    expect(g.getAttribute('aria-label')).toBe('nose, wreck, last release 2 June 2015, no advisories');
    expect(g.querySelector('title')!.textContent).toBe(g.getAttribute('aria-label'));
    expect(g.querySelector('.ship-overlay')).not.toBeNull();
    const hit = g.querySelector('.hit')!;
    expect(Number(hit.getAttribute('width'))).toBeGreaterThanOrEqual(44);
  });

  it('truncates long names for display only', () => {
    const long = 'a-very-long-package-name-indeed';
    const g = ship(make(long, {}));
    const shown = g.querySelector('.ship-name')!.textContent!;
    expect(shown.endsWith('…')).toBe(true);
    expect(g.getAttribute('aria-label')).toContain(long);
  });

  it('keeps hostile names as text', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const tags = (e: Element) => [...e.querySelectorAll('*')].map((n) => n.tagName).sort();
    const g = ship(make(hostile, { state: 'alive' }));
    expect(tags(g)).toEqual(tags(ship(make('plain', { state: 'alive' }))));
    expect(g.querySelector('img')).toBeNull();
    expect(g.getAttribute('aria-label')).toContain(hostile);
    for (const e of g.querySelectorAll('*')) {
      expect([...e.attributes].some((a) => a.name.startsWith('on'))).toBe(false);
    }
  });
});
