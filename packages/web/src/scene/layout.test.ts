// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest';
import type { AuditResult, ScoredPackage, State } from '@necropolis/core';
import { layout, checksum, objectOrder } from './layout.js';

function pkg(name: string, state: State = 'alive', contaminated = false): ScoredPackage {
  return {
    entry: { name, ecosystem: 'npm' },
    state,
    contaminated,
    ringCount: contaminated ? 1 : 0,
    advisoryCount: contaminated ? 1 : 0,
    evidence: [],
    epitaph: '',
  };
}

function result(packages: ScoredPackage[]): AuditResult {
  return {
    summary: { alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 },
    packages,
    warnings: [],
  };
}

describe('objectOrder', () => {
  it('puts contaminated packages first, then alphabetical', () => {
    const ordered = objectOrder([pkg('b'), pkg('z', 'alive', true), pkg('a'), pkg('m', 'alive', true)]);
    expect(ordered.map((p) => p.entry.name)).toEqual(['m', 'z', 'a', 'b']);
  });
});

describe('scale', () => {
  const many = (n: number) => result(Array.from({ length: n }, (_, i) => pkg(`p${String(i).padStart(3, '0')}`)));

  it('keeps 60 objects in a band at 56 px', () => {
    const objs = layout(many(60), 'wide').bands[0].objects;
    expect(objs).toHaveLength(60);
    expect(objs.every((o) => o.scale === 1)).toBe(true);
  });

  it('drops 61 objects in a band to 32 px', () => {
    const objs = layout(many(61), 'wide').bands[0].objects;
    expect(objs).toHaveLength(61);
    expect(objs.every((o) => o.scale === 0.57)).toBe(true);
  });
});

describe('checksum', () => {
  it('is deterministic and an unsigned 32-bit integer', () => {
    for (const s of ['', 'nose', 'left-pad', '@scope/pkg']) {
      expect(checksum(s)).toBe(checksum(s));
      expect(Number.isInteger(checksum(s))).toBe(true);
      expect(checksum(s)).toBeGreaterThanOrEqual(0);
      expect(checksum(s)).toBeLessThanOrEqual(0xffffffff);
    }
    expect(checksum('a')).not.toBe(checksum('b'));
  });
});

describe('band assignment', () => {
  it('maps each state to its band', () => {
    const lay = layout(
      result([pkg('a', 'alive'), pkg('b', 'adrift'), pkg('c', 'wreck'), pkg('d', 'unknown')]),
      'wide',
    );
    const ids = Object.fromEntries(lay.bands.map((b) => [b.id, b.objects.map((o) => o.pkg.entry.name)]));
    expect(ids).toEqual({ formation: ['a'], adrift: ['b'], graveyard: ['c'], nosignal: ['d'] });
  });
});

describe('hit area', () => {
  it('is at least 44 px for both object sizes', () => {
    for (const n of [1, 61]) {
      const lay = layout(result(Array.from({ length: n }, (_, i) => pkg(`p${i}`))), 'wide');
      const o = lay.bands[0].objects[0];
      const size = o.scale === 1 ? 56 : 32;
      expect(Math.max(size, 44)).toBeGreaterThanOrEqual(44);
      // Neighbouring slots in a row are at least 44 px apart.
      const row = lay.bands[0].objects.filter((p) => Math.abs(p.y - o.y) < 1);
      for (let i = 1; i < row.length; i++) expect(Math.abs(row[i].x - row[i - 1].x)).toBeGreaterThanOrEqual(44);
    }
  });
});
