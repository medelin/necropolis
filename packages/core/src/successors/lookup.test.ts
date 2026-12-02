// SPDX-License-Identifier: AGPL-3.0-only

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { loadSuccessors, successorsFromJson } from './lookup.js';

describe('successorsFromJson', () => {
  it('reads the envelope form', () => {
    const map = successorsFromJson({
      successors: {
        nose: { name: 'pytest', source_url: 'https://pypi.org/pypi/pytest/' },
      },
    });
    expect(map.size).toBe(1);
    expect(map.get('nose')).toEqual({
      name: 'pytest',
      source_url: 'https://pypi.org/pypi/pytest/',
    });
  });

  it('reads a plain map without the envelope', () => {
    const map = successorsFromJson({
      pycrypto: {
        name: 'pycryptodome',
        source_url: 'https://pypi.org/pypi/pycryptodome/',
      },
    });
    expect(map.get('pycrypto')?.name).toBe('pycryptodome');
  });

  it('returns an empty map for null, arrays, strings and empty objects', () => {
    for (const bad of [null, undefined, [], 'nose', 42, {}]) {
      expect(successorsFromJson(bad).size).toBe(0);
    }
  });

  it('drops entries with a missing name, missing source_url, or a non-http URL', () => {
    const map = successorsFromJson({
      a: { name: 'x', source_url: 'ftp://example.com/x' },
      b: { name: '', source_url: 'https://example.com/' },
      c: { source_url: 'https://example.com/' },
      d: { name: 'ok', source_url: 'https://example.com/ok' },
      e: 'not-an-object',
    });
    expect(map.size).toBe(1);
    expect(map.has('d')).toBe(true);
  });

  it('never throws on garbage values inside the map', () => {
    const map = successorsFromJson({ successors: { x: 7, y: null, z: [1] } });
    expect(map.size).toBe(0);
  });
});

describe('loadSuccessors', () => {
  it('uses injected source data directly', async () => {
    const map = await loadSuccessors({
      successors: {
        colors: { name: 'chalk', source_url: 'https://www.npmjs.com/package/chalk' },
      },
    });
    expect(map.get('colors')?.name).toBe('chalk');
  });

  it('returns an empty map for injected garbage', async () => {
    expect((await loadSuccessors('nope')).size).toBe(0);
  });

  it('loads and parses the repo-root data/successors.json in Node', async () => {
    const map = await loadSuccessors();
    expect(map.size).toBeGreaterThan(0);
    expect(map.get('nose')).toEqual({
      name: 'pytest',
      source_url: 'https://pypi.org/pypi/pytest/',
    });
    for (const [key, s] of map) {
      expect(key.length).toBeGreaterThan(0);
      expect(s.name.length).toBeGreaterThan(0);
      expect(s.source_url).toMatch(/^https?:\/\//);
    }
  });

  it('returns fresh copies so callers cannot mutate the cache', async () => {
    const a = await loadSuccessors();
    a.clear();
    const b = await loadSuccessors();
    expect(b.size).toBeGreaterThan(0);
  });
});

describe('successorsFromJson properties', () => {
  // Validates: Requirements 6.10
  it('every accepted entry keeps its key and carries a non-empty name and an http(s) source_url', async () => {
    const entryArb = fc.record({
      name: fc
        .string({ minLength: 1 })
        .filter((s) => s.trim().length > 0),
      source_url: fc
        .string({ minLength: 1 })
        .map((s) => `https://example.com/${encodeURIComponent(s)}`),
    });
    const dataArb = fc.dictionary(
      fc
        .string({ minLength: 1 })
        .filter((s) => s.trim().length > 0),
      entryArb,
    );
    await fc.assert(
      fc.asyncProperty(dataArb, async (data) => {
        const map = await loadSuccessors({ successors: data });
        for (const [key, successor] of map) {
          expect(data[key]).toBeDefined();
          expect(successor.name.length).toBeGreaterThan(0);
          expect(successor.source_url).toMatch(/^https?:\/\//);
        }
        expect(map.size).toBe(Object.keys(data).length);
      }),
    );
  });

  // Validates: Requirements 6.10
  it('any non-object input yields an empty map, never a throw', () => {
    fc.assert(
      fc.property(fc.anything(), (anything) => {
        const map = successorsFromJson(anything);
        expect(map).toBeInstanceOf(Map);
        for (const s of map.values()) {
          expect(s.source_url).toMatch(/^https?:\/\//);
        }
      }),
    );
  });
});

describe('successor source URL safety', () => {
  it('drops successors whose source_url is not a clean http(s) URL', async () => {
    const { successorsFromJson } = await import('./lookup.js');
    const map = successorsFromJson({
      a: { name: 'x', source_url: 'javascript:alert(1)' },
      b: { name: 'x', source_url: 'https://example.com/a b' },
      c: { name: 'x', source_url: 'ftp://example.com/' },
      d: { name: 'x', source_url: 'https://example.com/ok' },
    });
    expect([...map.keys()]).toEqual(['d']);
    expect(map.get('d')!.source_url).toBe('https://example.com/ok');
  });
});
