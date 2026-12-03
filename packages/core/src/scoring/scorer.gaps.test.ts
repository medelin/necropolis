// SPDX-License-Identifier: AGPL-3.0-only
// Gap tests for scorePackage(): day-level threshold edges, odd dates, signal
// precedence, hostile names. Validates: Requirements 6.1-6.5, 6.9, 6.10

import { describe, expect, it } from 'vitest';
import { scorePackage } from './scorer.js';
import type { ScoredPackage, Successor } from './scorer.js';
import type { Entry } from '../parsers/types.js';
import type { RegistryData } from '../sources/types.js';

const NOW = Date.parse('2026-01-15T10:00:00.000Z');
const clock = { now: () => NOW };

function score(
  registry: Partial<RegistryData> | null,
  entry: Partial<Entry> = {},
  successors = new Map<string, Successor>(),
): ScoredPackage {
  const e: Entry = { name: 'driftwood', ecosystem: 'pypi', ...entry };
  const reg: RegistryData | null =
    registry === null ? null : { latestVersion: '1.0.0', latestPublishedAt: '2025-12-01T00:00:00Z', ...registry };
  return scorePackage(e, reg, [], clock, successors);
}

describe('day-level threshold edges (Req 6.1, 6.2, 6.4)', () => {
  it('one day inside 24 months is alive', () => {
    expect(score({ latestPublishedAt: '2024-01-16T00:00:00Z' }).state).toBe('alive');
  });
});

describe('odd release dates', () => {
  it('a release dated after the audit time is alive', () => {
    expect(score({ latestPublishedAt: '2027-06-01T00:00:00Z' }).state).toBe('alive');
  });

  it('an unparsable date is a presumed wreck whose evidence quotes the value (Req 6.4)', () => {
    const p = score({ latestPublishedAt: 'sometime last spring' });
    expect(p.state).toBe('wreck');
    expect(p.wreckReason).toBe('presumed');
    expect(p.evidence.some((e) => e.fact.includes('sometime last spring'))).toBe(true);
  });
});

describe('explicit signals (Req 6.3)', () => {
  const recent = { latestPublishedAt: '2026-01-10T00:00:00Z' };

  it('a deprecated pinned version wrecks a recently released package', () => {
    const p = score({ ...recent, deprecatedPinned: 'use something else' }, { ecosystem: 'npm', pinnedVersion: '1.0.0' });
    expect(p.state).toBe('wreck');
    expect(p.wreckReason).toBe('deprecated');
    expect(p.signalDetail).toBe('use something else');
  });

  it('deprecated takes precedence over yanked and inactive', () => {
    const p = score({ ...recent, deprecated: 'gone', pinnedYanked: true, isInactive: true });
    expect(p.wreckReason).toBe('deprecated');
  });

  it('yanked takes precedence over inactive', () => {
    const p = score({ ...recent, pinnedYanked: true, yankReason: 'broken', isInactive: true });
    expect(p.wreckReason).toBe('yanked');
    expect(p.signalDetail).toBe('broken');
  });

  it('a wreck from age alone never uses the word "dead" (Req 6.4, 6.9)', () => {
    const p = score({ latestPublishedAt: '2010-01-01T00:00:00Z' });
    const text = [p.epitaph, ...p.evidence.map((e) => e.fact)].join(' ');
    expect(text).not.toMatch(/\bdead\b/i);
    expect(p.epitaph).toContain('Presumed lost');
  });
});

describe('names and successors', () => {
  it('keeps a unicode name intact in the epitaph', () => {
    const name = '\u00fcber-pa\u0301ckage-\u65e5\u672c';
    expect(score({}, { name }).epitaph).toContain(name);
  });

  it('keeps a 5000-character name intact in epitaph and evidence', () => {
    const name = 'a'.repeat(5000);
    const p = score({ latestPublishedAt: '2023-06-01T00:00:00Z' }, { name });
    expect(p.state).toBe('adrift');
    expect(p.epitaph).toContain(name);
    expect(p.evidence[0].fact).toContain(name);
  });

  it('attaches the successor object to an unknown package (Req 6.10)', () => {
    const successor = { name: 'newer', source_url: 'https://example.org/newer' };
    const p = score(null, {}, new Map([['driftwood', successor]]));
    expect(p.state).toBe('unknown');
    expect(p.successor).toEqual(successor);
  });
});
