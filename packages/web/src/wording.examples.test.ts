// SPDX-License-Identifier: AGPL-3.0-only

import { describe as suite, expect, it } from 'vitest';
import type { ScoredPackage } from '@necropolis/core';
import { advisoryCountPhrase, advisoryPhrase, describe, displayName, releasePhrase, stateLabel } from './wording.js';

function pkg(over: Partial<ScoredPackage>): ScoredPackage {
  return {
    entry: { name: 'nose', ecosystem: 'pypi' },
    state: 'alive',
    contaminated: false,
    ringCount: 0,
    advisoryCount: 0,
    evidence: [],
    epitaph: '',
    ...over,
  } as ScoredPackage;
}

suite('wording examples', () => {
  it('describes an explicit wreck', () => {
    const p = pkg({ state: 'wreck', wreckReason: 'inactive', lastPublishedAt: '2015-06-02T10:00:00Z' });
    expect(describe(p)).toBe('nose, wreck, last release 2 June 2015, no advisories');
  });

  it('phrases release states', () => {
    expect(releasePhrase(pkg({ state: 'adrift', lastPublishedAt: '2021-03-01T00:00:00Z' }))).toBe('silent since 2021');
    expect(releasePhrase(pkg({ state: 'wreck', wreckReason: 'presumed', lastPublishedAt: '2010-01-01T00:00:00Z' }))).toBe('presumed lost');
    expect(releasePhrase(pkg({ state: 'unknown' }))).toBe('no signal');
    expect(stateLabel(pkg({ state: 'unknown' }))).toBe('no signal');
    expect(advisoryPhrase(pkg({ advisoryCount: 3 }))).toBe('3 advisories');
  });

  it('truncates long names', () => {
    expect(displayName('a'.repeat(16))).toBe('a'.repeat(16));
    expect(displayName('a'.repeat(17))).toBe('a'.repeat(15) + '\u2026');
  });
});

suite('advisory count wording', () => {
  it('uses the singular for 1 and the plural for 0, 2 and 3', () => {
    expect(advisoryCountPhrase(1)).toBe('1 advisory');
    expect(advisoryCountPhrase(2)).toBe('2 advisories');
    expect(advisoryCountPhrase(3)).toBe('3 advisories');
    expect(advisoryCountPhrase(0)).toBe('0 advisories');
  });
});
