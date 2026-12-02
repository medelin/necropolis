// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type { CheckPackageResult, CoreDeps } from '@necropolis/core';
import { runGate } from './gate.js';
import type { CheckPackageFn } from './gate.js';

// Feature: mcp-gate, Property 7: Core state unknown or an internal error never blocks alone
// **Validates: Requirements 4.1, 4.2, 4.3**

const deps: CoreDeps = {
  fetch: async () => {
    throw new Error('network must not be used');
  },
  clock: { now: () => 0 },
  cache: { get: () => undefined, set: () => undefined },
};

const unknownResult = (name: string): CheckPackageResult => ({
  entry: { name, ecosystem: 'npm' },
  state: 'unknown',
  contaminated: false,
  ringCount: 0,
  evidence: [{ fact: `registry did not answer for ${name}`, source_url: 'https://registry.npmjs.org/x', observed_at: '2026-01-01T00:00:00.000Z' }],
  epitaph: '',
});

const names = fc.array(fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/), { minLength: 1, maxLength: 4 });
const failure = fc.oneof(
  fc.string().map((m) => new Error(m)),
  fc.string().map((m) => m as unknown),
  fc.constant(undefined as unknown),
  fc.constant(null as unknown),
);

describe('Property 7: Core state unknown or an internal error never blocks alone', () => {
  it('allows when every package is unknown', () =>
    fc.assert(
      fc.asyncProperty(names, async (list) => {
        const lookup: CheckPackageFn = async (_e, name) => unknownResult(name);
        const result = await runGate(`npm install ${list.join(' ')}`, deps, { checkPackage: lookup });
        expect(result.verdict).toBe('allow');
        expect(result.checks.every((c) => !c.blocked)).toBe(true);
        expect(result.notes.some((n) => n.text.includes('no signal'))).toBe(true);
      }),
      { numRuns: 100 },
    ));

  it('allows with an internalError note when the lookup throws or rejects', () =>
    fc.assert(
      fc.asyncProperty(names, failure, fc.boolean(), async (list, thrown, sync) => {
        const lookup = (sync
          ? () => {
              throw thrown;
            }
          : () => Promise.reject(thrown)) as unknown as CheckPackageFn;
        const result = await runGate(`pip install ${list.join(' ')}`, deps, { checkPackage: lookup });
        expect(result.verdict).toBe('allow');
        expect(result.internalError).toBeDefined();
        expect(result.checks.every((c) => !c.blocked)).toBe(true);
        expect(result.notes.some((n) => n.text.startsWith('internal error, gate failed open'))).toBe(true);
      }),
      { numRuns: 100 },
    ));

  it('does not let an unknown package hide a block for another package', () =>
    fc.assert(
      fc.asyncProperty(names, async (list) => {
        const lookup: CheckPackageFn = async (_e, name) =>
          name === list[0] ? { ...unknownResult(name), state: 'wreck' } : unknownResult(name);
        const result = await runGate(`npm install ${list.join(' ')}`, deps, { checkPackage: lookup });
        expect(result.verdict).toBe('block');
      }),
      { numRuns: 100 },
    ));
});
