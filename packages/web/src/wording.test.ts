// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ScoredPackage } from '@necropolis/core';
import * as wording from './wording.js';

/**
 * Property 3: Wording — evidence, not verdicts.
 * Example-based cases live in wording.examples.test.ts.
 */

const DEAD = /dead/i;

const nameArb = fc
  .oneof(
    fc.string({ maxLength: 40 }),
    fc.stringMatching(/^[a-z0-9._-]{1,30}$/),
    fc.constantFrom('<script>', 'a"b', "o'brien", '日本語', '😀pkg', '@scope/pkg'),
  )
  .filter((n) => !DEAD.test(n));

const isoArb = fc
  .integer({ min: Date.UTC(1995, 0, 1), max: Date.UTC(2035, 0, 1) })
  .map((ms) => new Date(ms).toISOString());

type Reason = NonNullable<ScoredPackage['wreckReason']>;

const pkgArb: fc.Arbitrary<ScoredPackage> = fc
  .record({
    name: nameArb,
    ecosystem: fc.constantFrom('pypi', 'npm'),
    state: fc.constantFrom('alive', 'adrift', 'wreck', 'unknown'),
    reason: fc.option(fc.constantFrom<Reason>('deprecated', 'yanked', 'inactive', 'presumed'), {
      nil: undefined,
    }),
    date: fc.option(isoArb, { nil: undefined }),
    advisoryCount: fc.nat({ max: 50 }),
    detail: fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
  })
  .map(
    (r) =>
      ({
        entry: { name: r.name, ecosystem: r.ecosystem },
        state: r.state,
        contaminated: r.advisoryCount > 0,
        ringCount: 0,
        advisoryCount: r.advisoryCount,
        evidence: [],
        epitaph: '',
        lastPublishedAt: r.date,
        wreckReason: r.reason,
        signalDetail: r.detail,
      }) as ScoredPackage,
  );

/** Every string wording.ts can produce for a package. */
function allStrings(p: ScoredPackage): string[] {
  const out = [
    wording.stateLabel(p),
    wording.releasePhrase(p),
    wording.advisoryPhrase(p),
    wording.describe(p),
    wording.displayName(p.entry.name),
    wording.explicitSignalPhrase(p),
    wording.releaseYear(p),
    wording.releaseDate(p),
  ];
  return out.filter((s): s is string => s !== undefined);
}

describe('Property 3: wording is evidence, not verdicts', () => {
  // **Validates: Requirements 15.5, 15.6**
  it('no string contains "dead" without an explicit signal', () => {
    fc.assert(
      fc.property(pkgArb, (p) => {
        fc.pre(!wording.hasExplicitSignal(p));
        for (const s of allStrings(p)) expect(s).not.toMatch(DEAD);
      }),
      { numRuns: 300 },
    );
  });

  // **Validates: Requirements 15.2**
  it('adrift packages with a date read "silent since <year>"', () => {
    fc.assert(
      fc.property(pkgArb, (p) => {
        fc.pre(p.state === 'adrift' && p.lastPublishedAt !== undefined);
        expect(wording.releasePhrase(p)).toBe(`silent since ${wording.releaseYear(p)}`);
      }),
    );
  });

  // **Validates: Requirements 15.3**
  it('age-only wrecks read "presumed lost"', () => {
    fc.assert(
      fc.property(pkgArb, (p) => {
        fc.pre(p.state === 'wreck' && !wording.hasExplicitSignal(p));
        expect(wording.releasePhrase(p)).toBe('presumed lost');
        expect(wording.describe(p)).toContain('presumed lost');
      }),
    );
  });

  // **Validates: Requirements 15.4**
  it('unknown packages read "no signal"', () => {
    fc.assert(
      fc.property(pkgArb, (p) => {
        fc.pre(p.state === 'unknown');
        expect(wording.stateLabel(p)).toBe('no signal');
        expect(wording.releasePhrase(p)).toBe('no signal');
        expect(wording.describe(p)).toContain('no signal');
      }),
    );
  });

  // **Validates: Requirements 15.1, 15.5**
  it('only explicit signals produce a signal phrase', () => {
    fc.assert(
      fc.property(pkgArb, (p) => {
        expect(wording.explicitSignalPhrase(p) !== undefined).toBe(wording.hasExplicitSignal(p));
      }),
    );
  });

  // **Validates: Requirements 15.6**
  it('advisory phrase is consistent with the count', () => {
    fc.assert(
      fc.property(pkgArb, (p) => {
        const s = wording.advisoryPhrase(p);
        const n = p.advisoryCount;
        expect(s).toBe(n === 0 ? 'no advisories' : n === 1 ? '1 advisory' : `${n} advisories`);
      }),
    );
  });

  it('keeps the concrete example consistent', () => {
    const p = {
      entry: { name: 'nose', ecosystem: 'pypi' },
      state: 'adrift',
      lastPublishedAt: '2021-03-01T00:00:00Z',
      advisoryCount: 1,
    } as ScoredPackage;
    expect(wording.describe(p)).toBe('nose, adrift, silent since 1 March 2021, 1 advisory');
  });
});
