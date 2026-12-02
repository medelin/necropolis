// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { scorePackage } from './scorer.js';
import type { ScoredPackage, State } from './scorer.js';
import type { Entry } from '../parsers/types.js';
import type { RegistryData, Clock } from '../sources/types.js';

/** Fixed observation time: 15 January 2026, 10:00 UTC. */
const NOW_ISO = '2026-01-15T10:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);

const clock: Clock = { now: () => NOW_MS };

function entry(overrides: Partial<Entry> = {}): Entry {
  return { name: 'driftwood', ecosystem: 'pypi', ...overrides };
}

function registry(overrides: Partial<RegistryData> = {}): RegistryData {
  return {
    latestVersion: '1.2.0',
    latestPublishedAt: '2025-06-01T00:00:00Z',
    ...overrides,
  };
}

function score(
  e: Entry,
  reg: RegistryData | null,
  advisories: string[] = [],
): ScoredPackage {
  return scorePackage(e, reg, advisories, clock, new Map());
}

const advisories = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `GHSA-test-${String(i).padStart(4, '0')}`);

describe('age boundaries (24 / 48 months)', () => {
  // monthsBetween: 2024-01-15 -> 2026-01-15 is exactly 24 months -> alive.
  it('exactly 24 months of age is alive', () => {
    const p = score(entry(), registry({ latestPublishedAt: '2024-01-15T00:00:00Z' }));
    expect(p.state).toBe('alive');
  });

  it('just past 24 months (25 months) is adrift', () => {
    const p = score(entry(), registry({ latestPublishedAt: '2023-12-15T00:00:00Z' }));
    expect(p.state).toBe('adrift');
  });

  // 2022-01-15 -> 2026-01-15 is exactly 48 months -> still adrift.
  it('exactly 48 months of age is still adrift', () => {
    const p = score(entry(), registry({ latestPublishedAt: '2022-01-15T00:00:00Z' }));
    expect(p.state).toBe('adrift');
  });

  it('just past 48 months (49 months) is a presumed wreck', () => {
    const p = score(entry(), registry({ latestPublishedAt: '2021-12-15T00:00:00Z' }));
    expect(p.state).toBe('wreck');
    expect(p.wreckReason).toBe('presumed');
  });
});

describe('contamination ring thresholds', () => {
  const cases: [number, 0 | 1 | 2 | 3][] = [
    [0, 0],
    [1, 1],
    [2, 1],
    [3, 2],
    [5, 2],
    [6, 3],
  ];

  for (const [n, rings] of cases) {
    it(`${n} advisories -> ${rings} ring(s)`, () => {
      const p = score(
        entry({ pinnedVersion: '1.0.0' }),
        registry(),
        advisories(n),
      );
      expect(p.ringCount).toBe(rings);
      expect(p.advisoryCount).toBe(n);
      expect(p.contaminated).toBe(n > 0);
    });
  }
});

describe('no pinned version', () => {
  it('contaminated is false and ringCount 0 even with advisory IDs passed', () => {
    const p = score(
      entry({ range: '>=1.0' }), // no pinnedVersion
      registry(),
      advisories(6),
    );
    expect(p.contaminated).toBe(false);
    expect(p.ringCount).toBe(0);
    expect(p.advisoryCount).toBe(0);
  });
});

describe('state decision paths', () => {
  it('registry null -> unknown', () => {
    const p = score(entry({ pinnedVersion: '1.0.0' }), null, advisories(1));
    expect(p.state).toBe('unknown');
    expect(p.contaminated).toBe(false);
    expect(p.ringCount).toBe(0);
    expect(p.lastPublishedAt).toBeUndefined();
  });

  it('npm deprecation signal -> wreck (deprecated)', () => {
    const p = score(
      entry({ name: 'colors', ecosystem: 'npm', pinnedVersion: '1.4.0' }),
      registry({
        deprecated: 'this package is no longer supported',
        deprecatedPinned: 'broken by maintainer',
      }),
    );
    expect(p.state).toBe('wreck');
    expect(p.wreckReason).toBe('deprecated');
    expect(p.signalDetail).toBe('broken by maintainer');
  });

  it('PyPI yanked pinned release -> wreck (yanked)', () => {
    const p = score(
      entry({ pinnedVersion: '1.3.7' }),
      registry({
        pinnedYanked: true,
        yankReason: 'broken on Python 3.10',
      }),
    );
    expect(p.state).toBe('wreck');
    expect(p.wreckReason).toBe('yanked');
    expect(p.signalDetail).toBe('broken on Python 3.10');
  });

  it('PyPI Inactive classifier -> wreck (inactive)', () => {
    const p = score(
      entry(),
      registry({ isInactive: true }),
    );
    expect(p.state).toBe('wreck');
    expect(p.wreckReason).toBe('inactive');
  });

  it('recent release -> alive', () => {
    const p = score(entry(), registry());
    expect(p.state).toBe('alive');
    expect(p.wreckReason).toBeUndefined();
  });

  it('30-month-old release -> adrift', () => {
    const p = score(entry(), registry({ latestPublishedAt: '2023-07-15T00:00:00Z' }));
    expect(p.state).toBe('adrift');
    expect(p.wreckReason).toBeUndefined();
  });
});

describe('evidence', () => {
  it('every state carries evidence with clock-derived ISO 8601 observed_at', () => {
    const pkgs: ScoredPackage[] = [
      score(entry(), null),
      score(entry(), registry()),
      score(entry(), registry({ latestPublishedAt: '2023-07-15T00:00:00Z' })),
      score(entry(), registry({ latestPublishedAt: '2021-12-15T00:00:00Z' })),
      score(
        entry({ name: 'colors', ecosystem: 'npm', pinnedVersion: '1.4.0' }),
        registry({ deprecated: 'no longer supported' }),
      ),
    ];
    for (const p of pkgs) {
      expect(p.evidence.length).toBeGreaterThan(0);
      for (const e of p.evidence) {
        expect(e.observed_at).toBe(NOW_ISO);
        expect(e.source_url).toMatch(/^https:\/\//);
      }
    }
  });

  it('evidence cites the registry, the silence computation, and OSV results', () => {
    const p = score(entry({ pinnedVersion: '1.2.0' }), registry(), advisories(2));
    const facts = p.evidence.map((e) => e.fact).join('\n');
    expect(facts).toContain('latest release');
    expect(facts).toContain('months of silence');
    expect(facts).toContain('OSV.dev reports 2 advisories');
    expect(facts).toContain('GHSA-test-0000, GHSA-test-0001');
  });

  it('explicit-signal evidence names the deprecation signal', () => {
    const p = score(
      entry({ name: 'colors', ecosystem: 'npm' }),
      registry({ deprecated: 'no longer supported' }),
    );
    const facts = p.evidence.map((e) => e.fact).join('\n');
    expect(facts).toContain('npm deprecation signal');
  });

  it('OSV-free (no pin) result carries no OSV evidence item', () => {
    const p = score(entry(), registry());
    expect(p.evidence.some((e) => e.fact.includes('OSV'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Feature: core-analysis, Property 4: Scoring monotonic in age
// Validates: Requirements 6.11
// ---------------------------------------------------------------------------
describe('empty release date', () => {
  for (const ecosystem of ['npm', 'pypi'] as const) {
    it(`${ecosystem}: no "published" clause and no empty date in any fact`, () => {
      const wreck = score(
        entry({ ecosystem }),
        registry({ latestPublishedAt: '', deprecated: 'use something else' }),
      );
      const silent = score(entry({ ecosystem }), registry({ latestPublishedAt: '' }));
      for (const p of [wreck, silent]) {
        for (const e of p.evidence) {
          expect(e.fact).not.toMatch(/published \.$/);
          expect(e.fact).not.toContain('""');
        }
        const latest = p.evidence.find((e) => e.fact.includes('latest release of'));
        expect(latest?.fact).toBe(`Registry ${ecosystem}: latest release of "driftwood" is 1.2.0.`);
      }
      // Scoring is unchanged: deprecation still wins, unknown age is presumed lost.
      expect(wreck.wreckReason).toBe('deprecated');
      expect(silent.wreckReason).toBe('presumed');
    });
  }
});

describe('prop_scoring_monotonic_age', () => {
  const rank = (s: State): number =>
    ({ alive: 3, adrift: 2, wreck: 1, unknown: 0 })[s];

  /** Subtract n months from a Date, clamping the day when the target month is shorter. */
  function minusMonths(d: Date, n: number): Date {
    const out = new Date(d.getTime());
    const day = out.getUTCDate();
    out.setUTCDate(1);
    out.setUTCMonth(out.getUTCMonth() - n);
    const lastDay = new Date(
      Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0),
    ).getUTCDate();
    out.setUTCDate(Math.min(day, lastDay));
    return out;
  }

  it('a package with an older latest release never gets a strictly healthier state', () => {
    // Arbitrary clock: any instant between 2000 and 2100.
    const nowArb = fc.date({
      min: new Date(Date.UTC(2000, 0, 1)),
      max: new Date(Date.UTC(2100, 0, 1)),
      noInvalidDate: true,
    });
    // B's own age before "now": 0 to 100 months (small offset).
    const smallOffsetArb = fc.integer({ min: 0, max: 100 });
    // How much older A's release is than B's: at least 1 day, up to 200 months.
    const bigOffsetArb = fc.integer({ min: 1, max: 200 });

    fc.assert(
      fc.property(nowArb, smallOffsetArb, bigOffsetArb,
        (now, smallMonths, bigMonths) => {
          const clock: Clock = { now: () => now.getTime() };
          const bDate = minusMonths(now, smallMonths);
          const aDate = minusMonths(bDate, bigMonths);

          // A must be strictly older than B (at least 1 day earlier).
          const aMs = aDate.getTime() - 24 * 60 * 60 * 1000;
          const bMs = bDate.getTime();

          const mkRegistry = (publishedMs: number): RegistryData => ({
            latestVersion: '1.2.0',
            latestPublishedAt: new Date(publishedMs).toISOString(),
            // No explicit signals: exercise the age bands, not the
            // "any signal -> wreck" path, which is trivially monotone.
          });

          const pA = scorePackage(
            entry(),
            mkRegistry(aMs),
            [],
            clock,
            new Map(),
          );
          const pB = scorePackage(
            entry(),
            mkRegistry(bMs),
            [],
            clock,
            new Map(),
          );

          expect(aMs).toBeLessThan(bMs);
          expect(rank(pA.state)).toBeLessThanOrEqual(rank(pB.state));
        }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Feature: core-analysis, Property 5: Scoring monotonic in advisory count
// Validates: Requirements 6.12
// ---------------------------------------------------------------------------
describe('prop_scoring_monotonic_advisories', () => {
  it('more advisories for the same pinned version never yields fewer rings', () => {
    const bArb = fc.integer({ min: 0, max: 50 });
    const aArb = fc.integer({ min: 1, max: 60 });

    fc.assert(
      fc.property(bArb, aArb, (b, aRaw) => {
        const a = Math.max(aRaw, b + 1); // enforce a > b
        // Entry with a pin so contamination applies; registry answers (non-null)
        // so the unknown path (which forces clean) is not taken.
        const e = entry({ pinnedVersion: '1.2.0' });
        const reg = registry();

        const pA = scorePackage(e, reg, advisories(a), clock, new Map());
        const pB = scorePackage(e, reg, advisories(b), clock, new Map());

        expect(a).toBeGreaterThan(b);
        expect(pA.ringCount).toBeGreaterThanOrEqual(pB.ringCount);
        expect(pA.contaminated).toBe(a > 0);
      }),
      { numRuns: 200 },
    );
  });
});
