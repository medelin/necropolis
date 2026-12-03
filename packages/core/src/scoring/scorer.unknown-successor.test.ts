// SPDX-License-Identifier: AGPL-3.0-only
// Validates: Requirements 6.9, 6.10 (an unknown package with a successor names it in the epitaph).

import { describe, expect, it } from 'vitest';
import { scorePackage } from './scorer.js';
import type { Successor } from './scorer.js';
import type { Entry } from '../parsers/types.js';

const clock = { now: () => Date.parse('2026-01-15T10:00:00.000Z') };
const entry: Entry = { name: 'driftwood', ecosystem: 'pypi' };

describe('scorePackage: unknown package with a successor', () => {
  it('ends the epitaph with "Survived by newer."', () => {
    const successor: Successor = { name: 'newer', source_url: 'https://example.org/newer' };
    const p = scorePackage(entry, null, [], clock, new Map([['driftwood', successor]]));
    expect(p.state).toBe('unknown');
    expect(p.successor).toEqual(successor);
    expect(p.epitaph).toBe('Ghost: driftwood. No signal from the registry. Survived by newer.');
    expect(p.epitaph.endsWith('Survived by newer.')).toBe(true);
  });

  it('leaves the epitaph without a successor line when there is none', () => {
    const p = scorePackage(entry, null, [], clock, new Map());
    expect(p.epitaph).toBe('Ghost: driftwood. No signal from the registry.');
  });
});
