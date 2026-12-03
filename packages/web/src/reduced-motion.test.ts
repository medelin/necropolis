// SPDX-License-Identifier: AGPL-3.0-only
// Validates: Requirement 13 (prefers-reduced-motion honoured) by parsing the CSS in packages/web/styles.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const STYLES = join(WEB, 'styles');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

interface Rule {
  file: string;
  context: string[];
  selector: string;
  decls: { prop: string; value: string; important: boolean }[];
}

function parse(file: string, css: string, context: string[] = []): Rule[] {
  const out: Rule[] = [];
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
    if (prelude.startsWith('@keyframes')) {
      // Keyframe bodies are not rules of their own.
    } else if (prelude.startsWith('@')) out.push(...parse(file, body, [...context, prelude]));
    else {
      const decls = body
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const k = d.indexOf(':');
          const raw = d.slice(k + 1).trim();
          return {
            prop: d.slice(0, k).trim().toLowerCase(),
            value: raw.replace(/\s*!important$/, ''),
            important: /!important$/.test(raw),
          };
        });
      out.push({ file, context, selector: prelude, decls });
    }
    i = j;
  }
  return out;
}

const FILES = readdirSync(STYLES).filter((f) => f.endsWith('.css')).sort();
const RULES = FILES.flatMap((f) => parse(f, stripComments(readFileSync(join(STYLES, f), 'utf8'))));
const REDUCED = '(prefers-reduced-motion: reduce)';
const inReduced = (r: Rule): boolean => r.context.some((c) => c.includes(REDUCED));

const isMotionProp = (p: string): boolean => /^(animation|transition)(-name|-duration)?$/.test(p);
/** A declaration that starts motion: not `none`, not a zero duration. */
function startsMotion(prop: string, value: string): boolean {
  if (!isMotionProp(prop)) return false;
  if (prop === 'animation-name') return value !== 'none';
  if (prop === 'animation-duration' || prop === 'transition-duration') return !/^0(s|ms)?$/.test(value);
  return !/^none\b/.test(value);
}

const motionRules = RULES.filter((r) => !inReduced(r) && r.decls.some((d) => startsMotion(d.prop, d.value)));
const reducedRules = RULES.filter(inReduced);

/** Reduced-motion rules that set motion to `none` (or a zero duration) with !important. */
const neutralisers = reducedRules.filter((r) =>
  r.decls.some((d) => isMotionProp(d.prop) && d.important && !startsMotion(d.prop, d.value)),
);

function classesOf(selector: string): string[] {
  return [...selector.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]!);
}

/** True when some neutraliser matches every element the selector can match. */
function neutralised(selector: string): boolean {
  return selector.split(',').every((part) => {
    const classes = classesOf(part);
    return neutralisers.some((n) =>
      n.selector.split(',').some((ns) => {
        const t = ns.trim();
        if (/^\*(, ?\*::(before|after))?$/.test(t) || t === '*') return true;
        const nc = classesOf(t);
        return nc.length > 0 && nc.every((c) => classes.includes(c)) && !/:not\(|\[data-motion/.test(t);
      }),
    );
  });
}

describe('prefers-reduced-motion in the styles', () => {
  it('parses every stylesheet and finds the animated rules', () => {
    expect(FILES).toContain('motion.css');
    expect(motionRules.length).toBeGreaterThan(0);
  });

  it('has a global neutraliser (* with animation and transition none !important)', () => {
    const globalRule = neutralisers.find((r) => r.selector.split(',').some((s) => s.trim() === '*'));
    expect(globalRule, 'no * rule under prefers-reduced-motion').toBeDefined();
    const props = globalRule!.decls.filter((d) => d.important && !startsMotion(d.prop, d.value)).map((d) => d.prop);
    expect(props).toContain('animation');
    expect(props).toContain('transition');
  });

  it('loads the global neutraliser after nothing that could out-rank it (it is !important)', () => {
    for (const n of neutralisers) {
      for (const d of n.decls.filter((x) => isMotionProp(x.prop))) expect(d.important, `${n.file} ${n.selector}`).toBe(true);
    }
  });

  it('every stylesheet that declares motion is imported by main.ts', () => {
    const main = readFileSync(join(WEB, 'src', 'main.ts'), 'utf8');
    for (const f of new Set([...motionRules, ...neutralisers].map((r) => r.file))) {
      expect(main, f).toContain(`styles/${f}`);
    }
  });

  for (const r of motionRules) {
    const what = r.decls.filter((d) => startsMotion(d.prop, d.value)).map((d) => `${d.prop}: ${d.value}`).join('; ');
    const where = `${r.file} ${r.context.length ? `[${r.context.join(' > ')}] ` : ''}${r.selector.replace(/\s+/g, ' ')}`;
    it(`is neutralised under reduced motion: ${where} { ${what} }`, () => {
      expect(neutralised(r.selector)).toBe(true);
    });
  }

  it('no transition is declared anywhere except the reduced-motion reset', () => {
    const transitions = RULES.filter((r) => !inReduced(r) && r.decls.some((d) => d.prop.startsWith('transition')));
    expect(transitions.map((r) => `${r.file} ${r.selector}`)).toEqual([]);
  });

  it('the scan line is hidden under reduced motion', () => {
    const hidden = reducedRules.some(
      (r) => r.selector.includes('.scan-line') && r.decls.some((d) => d.prop === 'display' && d.value === 'none' && d.important),
    );
    expect(hidden).toBe(true);
  });
});
