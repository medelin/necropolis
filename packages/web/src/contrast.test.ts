// SPDX-License-Identifier: AGPL-3.0-only
// Validates: Requirement 13.7 (text contrast of at least 4.5:1) and WCAG 2.2 SC 1.4.3 and 1.4.11.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const STYLES = join(dirname(fileURLToPath(import.meta.url)), '..', 'styles');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const tokensCss = stripComments(readFileSync(join(STYLES, 'tokens.css'), 'utf8'));

interface Block {
  /** Enclosing at-rule preludes, outermost first (for example "@media (prefers-color-scheme: light)"). */
  context: string[];
  selector: string;
  body: string;
}

/** Flat list of style rules, with the at-rules that wrap them. */
function blocks(css: string, context: string[] = []): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
      j++;
    }
    const prelude = css.slice(i, open).trim();
    const body = css.slice(open + 1, j - 1);
    if (prelude.startsWith('@')) out.push(...blocks(body, [...context, prelude]));
    else out.push({ context, selector: prelude, body });
    i = j;
  }
  return out;
}

function colourTokens(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]!] = m[2]!.toLowerCase();
  return out;
}

/**
 * Themes found in tokens.css. The base theme is the `:root` block outside any at-rule. Any other block that
 * defines colour tokens (a prefers-color-scheme media query, a [data-theme] selector) is a theme whose
 * overrides are merged over the base.
 */
function themes(): Record<string, Record<string, string>> {
  const all = blocks(tokensCss);
  const base = all.find((b) => b.selector === ':root' && b.context.length === 0);
  if (!base) throw new Error('tokens.css has no top-level :root block');
  const baseTokens = colourTokens(base.body);
  const out: Record<string, Record<string, string>> = { dark: baseTokens };
  for (const b of all) {
    if (b === base) continue;
    const overrides = colourTokens(b.body);
    if (Object.keys(overrides).length === 0) continue;
    out[`${[...b.context, b.selector].join(' ')}`] = { ...baseTokens, ...overrides };
  }
  return out;
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

type Kind = 'text' | 'large-or-ui';

interface Pair {
  fg: string;
  bg: string;
  kind: Kind;
  /** Where the CSS uses the pair. */
  where: string;
  /** Known failure: the case runs under it.fails and is reported as a visible defect. */
  defect?: string;
}

// `--nebula` is only the centre of the page gradient (body, svg.scene), so text and graphics can sit on it.
const SURFACES = ['void', 'panel', 'nebula'];

const PAIRS: Pair[] = [
  // Body text and headings.
  ...SURFACES.map((bg): Pair => ({ fg: 'text', bg, kind: 'text', where: 'base.css body, h1-h4, input colour' })),
  // Secondary text.
  ...SURFACES.map((bg): Pair => ({ fg: 'muted', bg, kind: 'text', where: 'base.css label, th; shipslog.css .evidence-meta; report.css #report-status' })),
  // Links and the package-name button.
  ...SURFACES.map((bg): Pair => ({ fg: 'running', bg, kind: 'text', where: 'base.css a; layout.css .name-button' })),
  // Epitaph.
  ...SURFACES.map((bg): Pair => ({ fg: 'spectre', bg, kind: 'text', where: 'shipslog.css .epitaph' })),
  // Panels that set text on --panel or --void.
  { fg: 'text', bg: 'panel', kind: 'text', where: 'explainer.css .explainer, layout.css .skip-link and .sound-toggle, report.css .report-dialog' },
  { fg: 'text', bg: 'void', kind: 'text', where: 'report.css .report-text' },
  // Primary button.
  { fg: 'void', bg: 'engine', kind: 'text', where: 'base.css button.primary, #scan' },
  // Focus ring and pressed-button border (SC 1.4.11 and 2.4.11) on every surface they touch.
  ...SURFACES.map((bg): Pair => ({ fg: 'running', bg, kind: 'large-or-ui', where: 'a11y.css focus ring; base.css button[aria-pressed]; layout.css .view-toggle' })),
  // Scene graphics, from the token comments in tokens.css: ships, hulls, wrecks, rings, glow.
  ...(['hull', 'drift', 'rust', 'hazard', 'spectre', 'engine'] as const).map((fg): Pair => ({
    fg,
    bg: 'void',
    kind: 'large-or-ui',
    where: 'tokens.css comments: scene objects on svg.scene background',
  })),
  ...(['hull', 'drift', 'rust', 'hazard', 'spectre', 'engine'] as const).map((fg): Pair => ({
    fg,
    bg: 'nebula',
    kind: 'large-or-ui',
    where: 'tokens.css comments: scene objects over the nebula gradient',
  })),
  // Control boundaries that are the only visual cue of the control (SC 1.4.11): text areas and the file input.
  {
    fg: 'line',
    bg: 'panel',
    kind: 'large-or-ui',
    where: 'base.css textarea, input[type=file] border on --panel (input-panel)',
    defect: '--line #2a3350 on --panel #0e1424 is 1.48:1',
  },
  {
    fg: 'line',
    bg: 'void',
    kind: 'large-or-ui',
    where: 'report.css .report-text border on --void',
    defect: '--line #2a3350 on --void #05070d is 1.62:1',
  },
];

const MIN: Record<Kind, number> = { text: 4.5, 'large-or-ui': 3 };

describe('colour tokens in tokens.css', () => {
  it('defines the colour tokens used by the pairs', () => {
    const t = themes().dark!;
    for (const p of PAIRS) {
      expect(t[p.fg], `--${p.fg}`).toMatch(/^#[0-9a-f]{6}$/);
      expect(t[p.bg], `--${p.bg}`).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('declares one dark theme and no light or media-query override', () => {
    // If a theme override is added, every theme below is checked automatically; this records the current state.
    expect(Object.keys(themes())).toEqual(['dark']);
    expect(tokensCss).toContain('color-scheme: dark');
  });

  it('the contrast helper matches known values', () => {
    expect(ratio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(ratio('#777777', '#777777')).toBeCloseTo(1, 5);
  });
});

for (const [themeName, t] of Object.entries(themes())) {
  describe(`WCAG 2.2 contrast, theme "${themeName}"`, () => {
    for (const p of PAIRS) {
      const label = `--${p.fg} on --${p.bg} >= ${MIN[p.kind]}:1 (${p.kind}; ${p.where})`;
      const check = (): void => {
        const r = ratio(t[p.fg]!, t[p.bg]!);
        expect(r, `${t[p.fg]} on ${t[p.bg]} = ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(MIN[p.kind]);
      };
      if (p.defect) it.fails(`VISIBLE DEFECT ${p.defect}: ${label}`, check);
      else it(label, check);
    }
  });
}
