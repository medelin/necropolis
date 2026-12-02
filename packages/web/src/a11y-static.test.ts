// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AuditResult } from '@necropolis/core';
import { mountApp } from './app';
import { EXPLAINER_DEAD_SENTENCE } from './explainer';
import { runSample } from './sample';
import { hasExplicitSignal } from './wording';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(WEB, rel), 'utf8');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const CSS_FILES = ['base', 'layout', 'a11y', 'explainer', 'scene', 'shipslog', 'motion', 'fonts'].map((n) => `styles/${n}.css`);

// --- Contrast ---------------------------------------------------------------------------------

function tokens(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of stripComments(read('styles/tokens.css')).matchAll(/--([a-z]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out[m[1]!] = m[2]!;
  }
  return out;
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Text token on background token, as used by the stylesheets and the SVG text (see comments). */
const PAIRS: ReadonlyArray<readonly [fg: string, bg: string, where: string]> = [
  ['text', 'void', 'body, scene band counters, star-free scene background'],
  ['text', 'panel', 'header, table, Ship\'s log, explainer, inputs, buttons'],
  ['text', 'nebula', 'page gradient, pressed view toggle, scene gradient'],
  ['muted', 'void', 'band labels, ship release lines, probe mark'],
  ['muted', 'panel', 'labels, table headers, evidence meta'],
  ['muted', 'nebula', 'labels over the gradient'],
  ['running', 'void', 'links and name buttons on the page'],
  ['running', 'panel', 'links in panels, Ship\'s log, explainer'],
  ['running', 'nebula', 'pressed view toggle'],
  ['hazard', 'void', 'advisory badge count and label in the scene'],
  ['hazard', 'nebula', 'advisory label over the gradient'],
  ['spectre', 'panel', 'epitaph in the Ship\'s log'],
  ['spectre', 'void', 'epitaph over the page background'],
  ['void', 'engine', 'primary button "Scan the orbit"'],
];

describe('contrast (Requirement 13.7)', () => {
  const t = tokens();

  it('reads every token as a hex colour', () => {
    for (const n of ['void', 'panel', 'nebula', 'text', 'muted', 'running', 'engine', 'hazard', 'spectre']) {
      expect(t[n], n).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it.each(PAIRS)('%s on %s is at least 4.5:1 (%s)', (fg, bg) => {
    expect(contrast(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(4.5);
  });

  it('every text token used by the CSS or by SVG text is in the tested pairs', () => {
    const tested = new Set(PAIRS.map(([fg]) => fg));
    const used = new Set<string>();
    for (const f of CSS_FILES) {
      for (const m of stripComments(read(f)).matchAll(/(?<![-\w])color:\s*var\(--([a-z]+)\)/g)) used.add(m[1]!);
    }
    for (const f of ['src/scene/shapes.ts', 'src/scene/scene.ts']) {
      for (const m of read(f).matchAll(/'text',[\s\S]{0,500}?fill:var\(--([a-z]+)\)/g)) used.add(m[1]!);
    }
    // shapes.ts picks between two tokens for the name and the detail lines.
    used.add('text');
    used.add('muted');
    for (const tok of used) expect(tested.has(tok), `token --${tok} has no tested pair`).toBe(true);
  });

  it('the contrast helper matches known values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBeCloseTo(1, 5);
  });
});

// --- Flashing ---------------------------------------------------------------------------------

function seconds(v: string): number {
  return v.endsWith('ms') ? parseFloat(v) / 1000 : parseFloat(v);
}

describe('animation timing (Requirements 14.1, 13.8)', () => {
  const css = CSS_FILES.map((f) => stripComments(read(f))).join('\n');
  const decls = [...css.matchAll(/(?<![-\w])animation(?:-duration)?:\s*([^;]+);/g)].map((m) => m[1]!.trim());

  it('finds the animation declarations', () => {
    expect(decls.length).toBeGreaterThanOrEqual(6);
  });

  it('no repeating animation or transition is shorter than 1 s', () => {
    for (const d of decls) {
      if (/^none\b/.test(d)) continue;
      const durations = [...d.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)].map((m) => seconds(m[0]));
      if (/\binfinite\b/.test(d)) {
        expect(durations.length, d).toBeGreaterThan(0);
        for (const s of durations) expect(s, d).toBeGreaterThanOrEqual(1);
      }
    }
    expect(css).not.toMatch(/(?<![-\w])transition(?:-duration)?:\s*(?!none)\S/);
  });

  it('every infinite animation runs at least 1 s, so at most one cycle per second', () => {
    const infinite = decls.filter((d) => /\binfinite\b/.test(d));
    expect(infinite.length).toBeGreaterThanOrEqual(5);
    for (const d of infinite) {
      const s = seconds(d.match(/(\d*\.?\d+)(ms|s)\b/)![0]);
      expect(s, d).toBeGreaterThanOrEqual(1);
    }
  });

  it('the only sub-second animation is the one-shot Ship\'s log slide, which moves and never flashes', () => {
    const short = decls.filter((d) => {
      const m = d.match(/(\d*\.?\d+)(ms|s)\b/);
      return m !== null && seconds(m[0]) < 1;
    });
    expect(short.length).toBeLessThanOrEqual(1);
    for (const d of short) {
      expect(d).not.toMatch(/infinite/);
      expect(d).toMatch(/^shipslog-in-/);
    }
    const slide = [...stripComments(read('styles/shipslog.css')).matchAll(/@keyframes shipslog-in-[a-z]+\s*\{([^]*?\})\s*\}/g)];
    expect(slide.length).toBe(2);
    for (const k of slide) expect(k[1]).not.toMatch(/opacity|color|fill|filter|background/);
  });

  it('keyframe opacity swings in the motion sheet never go below 0.4', () => {
    for (const m of stripComments(read('styles/motion.css')).matchAll(/opacity:\s*([\d.]+)/g)) {
      expect(parseFloat(m[1]!)).toBeGreaterThanOrEqual(0.4);
    }
  });
});

// --- Vocabulary -------------------------------------------------------------------------------

const BANNED = [
  'star wars', 'star trek', 'millennium falcon', 'death star', 'tie fighter', 'x-wing', 'jedi', 'sith',
  'darth', 'skywalker', 'klingon', 'starfleet', 'battlestar', 'galactica', 'nostromo', 'xenomorph',
  'event horizon', 'interstellar', 'lucasfilm', 'disney', 'pixar', 'marvel', 'warner', 'paramount',
  'mass effect', 'halo infinite', 'starcraft', 'warhammer', 'kerbal', 'elite dangerous', 'no man\'s sky',
  'eve online', 'minecraft', 'pokemon', 'pokémon', 'nintendo', 'playstation', 'xbox', 'blizzard',
  'netflix', 'hbo', 'tolkien', 'hogwarts', 'matrix',
];

function bodyOf(file: string): ChildNode[] {
  return [...new JSDOM(read(file)).window.document.body.childNodes].filter((n) => (n as Element).tagName !== 'SCRIPT');
}

/** All text a reader or screen reader gets from an element subtree: text nodes plus label attributes. */
function copyOf(root: ParentNode): string {
  const parts: string[] = [];
  const walk = (n: Node): void => {
    if (n.nodeType === 3) parts.push(n.textContent ?? '');
    if (n.nodeType === 1) {
      const e = n as Element;
      for (const a of ['aria-label', 'title', 'alt', 'placeholder', 'aria-description']) {
        const v = e.getAttribute(a);
        if (v) parts.push(v);
      }
    }
    n.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return parts.join('\n');
}

describe('vocabulary (Requirements 15.5, 15.7)', () => {
  let page: string;
  let logs: Array<{ copy: string; explicit: boolean; name: string }> = [];
  let result: AuditResult;

  beforeAll(async () => {
    window.location.hash = '';
    document.body.replaceChildren(...bodyOf('index.html').map((n) => document.importNode(n, true)));
    const root = document.getElementById('app') as HTMLElement;
    result = await runSample();
    const app = mountApp(root, { sample: () => Promise.resolve(result) });
    (document.getElementById('try-sample') as HTMLElement).click();
    await app.whenIdle();
    page = copyOf(document.body);

    // Open the Ship's log of every package through the Manifest and read it.
    for (const p of result.packages) {
      const button = [...document.querySelectorAll<HTMLElement>('#manifest-view .name-button')].find(
        (b) => b.textContent === p.entry.name,
      );
      if (!button) continue;
      button.click();
      const dialog = document.getElementById('shipslog');
      if (dialog) logs.push({ copy: copyOf(dialog), explicit: hasExplicitSignal(p), name: p.entry.name });
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      document.getElementById('shipslog')?.remove();
    }
  }, 60_000);

  it('rendered the 30-package sample with scene, table, summary, header, input and explainer', () => {
    expect(result.packages.length).toBe(30);
    expect(document.querySelectorAll('svg.scene .scene-object').length).toBe(30);
    expect(document.querySelectorAll('#manifest-view tbody tr').length).toBe(30);
    expect(document.getElementById('summary')?.textContent).toMatch(/30 packages/);
    expect(document.querySelector('.site-header')).not.toBeNull();
    expect(document.getElementById('manifest-text')).not.toBeNull();
    expect(document.getElementById('how-it-works')).not.toBeNull();
    expect(logs.length).toBe(30);
  });

  it('contains no film, game or trademark terms', () => {
    const all = [page, ...logs.map((l) => l.copy)].join('\n').toLowerCase();
    for (const term of BANNED) {
      const re = new RegExp(`(?<![a-z])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`);
      expect(all, term).not.toMatch(re);
    }
  });

  it('the page says "dead" only in the explainer sentence, exactly once', () => {
    const count = page.split(EXPLAINER_DEAD_SENTENCE).length - 1;
    expect(count).toBe(1);
    expect(page.split(EXPLAINER_DEAD_SENTENCE).join('')).not.toMatch(/dead/i);
  });

  it('the Ship\'s log says "dead" only for packages with an explicit registry signal', () => {
    for (const l of logs) {
      if (!l.explicit) expect(l.copy, l.name).not.toMatch(/dead/i);
    }
  });
});

describe('vocabulary scan guards', () => {
  it('flags a banned term and a stray "dead"', () => {
    expect('The Death Star drifts'.toLowerCase()).toMatch(/(?<![a-z])death star(?![a-z])/);
    expect(`x ${EXPLAINER_DEAD_SENTENCE} y dead`.split(EXPLAINER_DEAD_SENTENCE).join('')).toMatch(/dead/i);
  });
});
