// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type { CheckPackageResult, CoreDeps, State } from '@necropolis/core';
import { isBlocked, runGate } from './gate.js';
import type { CheckPackageFn } from './gate.js';

// Feature: mcp-gate, Property 6: Verdict is a deterministic function of state and contamination
// **Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.8, 4.4**

const deps: CoreDeps = {
  fetch: async () => {
    throw new Error('network must not be used');
  },
  clock: { now: () => 0 },
  cache: { get: () => undefined, set: () => undefined },
};

const STATES: State[] = ['alive', 'adrift', 'wreck', 'unknown'];
const spec = fc.record({
  state: fc.constantFrom(...STATES),
  contaminated: fc.boolean(),
});

/** The rule from the design: wreck or contaminated blocks; everything else allows. */
const expectedBlocked = (state: State, contaminated: boolean): boolean => state === 'wreck' || contaminated;

describe('Property 6: Verdict is a deterministic function of state and contamination', () => {
  it('blocks iff any package is a wreck or contaminated, whatever the order', () =>
    fc.assert(
      fc.asyncProperty(fc.array(spec, { minLength: 1, maxLength: 5 }), async (specs) => {
        const names = specs.map((_, i) => `pkg${i}`);
        const table = new Map(names.map((n, i) => [n, specs[i]!]));
        const lookup: CheckPackageFn = async (ecosystem, name) => {
          const s = table.get(name)!;
          const out: CheckPackageResult = {
            entry: { name, ecosystem },
            state: s.state,
            contaminated: s.contaminated,
            ringCount: s.contaminated ? 1 : 0,
            evidence: [],
            epitaph: '',
          };
          return out;
        };
        const run = (list: string[]) => runGate(`npm install ${list.join(' ')}`, deps, { checkPackage: lookup });

        const result = await run(names);
        const want = specs.some((s) => expectedBlocked(s.state, s.contaminated));
        expect(result.verdict).toBe(want ? 'block' : 'allow');
        result.checks.forEach((c, i) => {
          expect(c.blocked).toBe(expectedBlocked(specs[i]!.state, specs[i]!.contaminated));
          expect(isBlocked(c)).toBe(c.blocked);
        });

        // Deterministic and order-independent.
        const again = await run(names);
        expect(again).toEqual(result);
        const reversed = await run([...names].reverse());
        expect(reversed.verdict).toBe(result.verdict);
      }),
      { numRuns: 200 },
    ));

  it('never blocks an invalid name', () => {
    expect(isBlocked({ state: 'invalid', contaminated: true })).toBe(false);
  });
});
