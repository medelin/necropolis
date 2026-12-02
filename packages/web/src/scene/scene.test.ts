// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditResult, ScoredPackage, State } from '@necropolis/core';
import { mountApp } from '../app';
import { buildScene } from './scene';

function pkg(name: string, state: State, contaminated = false): ScoredPackage {
  return {
    entry: { name, ecosystem: 'npm' },
    state,
    contaminated,
    ringCount: contaminated ? 1 : 0,
    advisoryCount: contaminated ? 2 : 0,
    evidence: [],
    epitaph: '',
  };
}

function result(packages: ScoredPackage[]): AuditResult {
  const summary = { alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 };
  for (const p of packages) {
    summary[p.state]++;
    if (p.contaminated) summary.contaminated++;
  }
  return { summary, packages, warnings: [] };
}

const MIXED = result([
  pkg('zeta', 'unknown'),
  pkg('alpha', 'alive'),
  pkg('nose', 'wreck'),
  pkg('beta', 'adrift', true),
  pkg('gamma', 'alive'),
  pkg('a-very-long-package-name-indeed', 'wreck'),
]);

const objects = (svg: SVGElement) => [...svg.querySelectorAll<SVGGElement>('g[role="button"]')];
const counter = (svg: SVGElement, band: string) =>
  svg.querySelector(`text.band-count[data-band="${band}"]`)?.textContent;

describe('buildScene', () => {
  it.each(['wide', 'narrow'] as const)('has one focusable button per package (%s)', (variant) => {
    const svg = buildScene(MIXED, variant);
    const items = objects(svg);
    expect(items).toHaveLength(MIXED.packages.length);
    for (const g of items) {
      expect(g.getAttribute('tabindex')).toBe('0');
      expect(g.querySelector('title')?.textContent).toContain(g.getAttribute('data-package')!);
    }
    expect(svg.getAttribute('viewBox')).toMatch(/^0 0 (1600 \d+(\.\d+)?|390 \d+(\.\d+)?)$/);
  });

  it('shows band counters equal to the audit summary', () => {
    const svg = buildScene(MIXED, 'wide');
    expect(counter(svg, 'formation')).toBe(String(MIXED.summary.alive));
    expect(counter(svg, 'adrift')).toBe(String(MIXED.summary.adrift));
    expect(counter(svg, 'graveyard')).toBe(String(MIXED.summary.wreck));
    expect(counter(svg, 'nosignal')).toBe(String(MIXED.summary.unknown));
  });

  it('shows 0 for empty bands and keeps their labels', () => {
    const svg = buildScene(result([pkg('only', 'alive')]), 'wide');
    expect(counter(svg, 'adrift')).toBe('0');
    expect(counter(svg, 'graveyard')).toBe('0');
    expect(counter(svg, 'nosignal')).toBe('0');
    const labels = [...svg.querySelectorAll('text.band-label')].map((t) => t.textContent);
    expect(labels).toEqual(['In formation', 'Adrift', 'Wreck', 'No signal']);
  });

  it('orders objects formation, adrift, wreck, no signal', () => {
    const states = objects(buildScene(MIXED, 'wide')).map((g) => g.getAttribute('data-state'));
    expect(states).toEqual(['alive', 'alive', 'adrift', 'wreck', 'wreck', 'unknown']);
  });

  it('truncates long names with an ellipsis and keeps the full name in the tooltip', () => {
    const g = objects(buildScene(MIXED, 'wide')).find((o) => o.getAttribute('data-package')?.startsWith('a-very'))!;
    const shown = g.querySelector('text')!.textContent!;
    expect(shown.endsWith('…')).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(16);
    expect(g.querySelector('title')!.textContent).toContain('a-very-long-package-name-indeed');
    expect(g.getAttribute('aria-label')).toContain('a-very-long-package-name-indeed');
  });

  it('uses labels of at least 13 and never calls a package dead', () => {
    const svg = buildScene(MIXED, 'wide');
    for (const t of svg.querySelectorAll('text')) {
      expect(Number(t.getAttribute('font-size'))).toBeGreaterThanOrEqual(13);
    }
    expect(svg.textContent!.toLowerCase()).not.toContain('dead');
    expect(svg.innerHTML.toLowerCase()).not.toContain('dead');
  });

  it('renders hostile names literally and adds no elements', () => {
    const benign = buildScene(result([pkg('plain', 'alive')]), 'wide');
    const hostile = '<img src=x onerror=alert(1)>';
    const svg = buildScene(result([pkg(hostile, 'alive')]), 'wide');
    const tags = (s: Element) => [...s.querySelectorAll('*')].map((e) => e.tagName).sort();
    expect(tags(svg)).toEqual(tags(benign));
    const g = objects(svg)[0];
    expect(g.getAttribute('data-package')).toBe(hostile);
    expect(g.querySelector('title')!.textContent).toContain(hostile);
    expect(svg.querySelector('img')).toBeNull();
    for (const e of svg.querySelectorAll('*')) {
      expect([...e.attributes].some((a) => a.name.startsWith('on'))).toBe(false);
    }
  });
});

describe('app mounts the scene above the table', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('renders scene before table and re-renders on viewport change without a new audit', async () => {
    const listeners: Array<() => void> = [];
    const mql = {
      matches: false,
      addEventListener: (_: string, fn: () => void) => {
        listeners.push(fn);
      },
    };
    vi.stubGlobal('matchMedia', () => mql);
    window.matchMedia = (() => mql) as unknown as typeof window.matchMedia;
    const sample = vi.fn(async () => MIXED);
    const root = document.createElement('div');
    document.body.appendChild(root);
    const app = mountApp(root, { sample });
    root.querySelector<HTMLAnchorElement>('#try-sample')!.click();
    await app.whenIdle();

    const scene = root.querySelector('#scene')!;
    const table = root.querySelector('table')!;
    expect(scene.querySelector('svg.scene-wide')).not.toBeNull();
    expect(scene.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    mql.matches = true;
    listeners.forEach((fn) => fn());
    expect(root.querySelector('#scene svg.scene-narrow')).not.toBeNull();
    expect(sample).toHaveBeenCalledTimes(1);
  });
});
