// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { parseCommandLine } from './parse-command.js';

// Feature: mcp-gate, Property 3: Parser never throws
// **Validates: Requirements 1.14**

const hostileFragment = fc.constantFrom(
  '"',
  "'",
  '`',
  '$(',
  '${',
  ')',
  '\u0000',
  '\\',
  '&',
  '&&',
  '||',
  '|',
  ';',
  '\n',
  '\r',
  '>',
  '2>&1',
  '<',
  '@',
  '@scope/',
  '[',
  ']',
  '==',
  ' ',
  '\t',
  'pip install ',
  'uv add ',
  'npm install ',
  'npm i ',
  'pnpm add ',
  'yarn add ',
  'sudo ',
  'FOO=bar ',
  '-r ',
  '--requirement=',
  'requests',
  '\u202e',
  '\ud800',
  '\u{1F480}',
);

const hostile = fc.array(fc.oneof(hostileFragment, fc.string({ maxLength: 6 })), { maxLength: 30 }).map((p) => p.join(''));

describe('Property 3: Parser never throws', () => {
  it('returns a well-formed result for any string', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (text) => {
        const out = parseCommandLine(text);
        expect(Array.isArray(out.requests)).toBe(true);
        expect(Array.isArray(out.notes)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('returns a well-formed result for hostile input (unbalanced quotes, $(, backticks, NUL)', () => {
    fc.assert(
      fc.property(hostile, (text) => {
        const out = parseCommandLine(text);
        expect(Array.isArray(out.requests)).toBe(true);
        expect(Array.isArray(out.notes)).toBe(true);
        for (const r of out.requests) {
          expect(typeof r.name).toBe('string');
          expect(['pypi', 'npm']).toContain(r.ecosystem);
        }
        for (const n of out.notes) expect(typeof n.text).toBe('string');
      }),
      { numRuns: 500 },
    );
  });

  it('does not throw for non-string input handed over by a careless caller', () => {
    for (const value of [undefined, null, 0, {}, [], Symbol('x')]) {
      expect(() => parseCommandLine(value as unknown as string)).not.toThrow();
    }
  });
});
