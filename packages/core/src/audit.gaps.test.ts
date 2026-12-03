// SPDX-License-Identifier: AGPL-3.0-only
// Gap tests for audit(): 150-package cap, whitespace manifests, duplicates,
// cache use, failure isolation. Fetch is a fixture adapter or a stub; no network.
// Validates: Requirements 7.1, 7.5, 7.6, 7.8, 8.2, 8.6

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { audit } from './audit.js';
import { makeFixtureFetch } from './sources/fixture-fetch.js';
import { CACHE_TTL_MS } from './sources/types.js';
import type { Cache, CoreDeps, FetchFn } from './sources/types.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const loader = async (p: string): Promise<unknown> =>
  JSON.parse(await readFile(join(repoRoot, p), 'utf-8')) as unknown;

const clock = { now: () => Date.parse('2026-12-02T10:59:00.560Z') };

function memoryCache(seed: Record<string, string> = {}): Cache & { sets: Array<[string, number]> } {
  const store = new Map<string, string>(Object.entries(seed));
  const sets: Array<[string, number]> = [];
  return {
    sets,
    get: (url) => store.get(url),
    set: (url, body, ttl) => {
      store.set(url, body);
      sets.push([url, ttl]);
    },
  };
}

/** A registry that answers 404 to everything. */
const notFound: FetchFn = async () => new Response('not found', { status: 404 });

function deps(fetch: FetchFn, cache: Cache = memoryCache()): CoreDeps {
  return { fetch, clock, cache };
}

const names = (n: number): string =>
  Array.from({ length: n }, (_, i) => `pkg-${i}`).join('\n');

describe('150-package cap (Req 7.8)', () => {
  it('processes exactly 150 packages without a warning', async () => {
    const r = await audit(names(150), 'requirements.txt', deps(notFound));
    expect(r.packages).toHaveLength(150);
    expect(r.warnings).toEqual([]);
  });

  it('keeps the first 150 in order and reports 1 omitted at 151', async () => {
    const r = await audit(names(151), 'requirements.txt', deps(notFound));
    expect(r.packages).toHaveLength(150);
    expect(r.packages[0].entry.name).toBe('pkg-0');
    expect(r.packages[149].entry.name).toBe('pkg-149');
    expect(r.warnings).toContain('Omitted 1 packages (limit 150)');
  });

  it('counts the omitted packages of a package.json too', async () => {
    const dependencies = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`pkg-${i}`, '^1.0.0']),
    );
    const r = await audit(JSON.stringify({ dependencies }), 'package.json', deps(notFound));
    expect(r.packages).toHaveLength(150);
    expect(r.warnings).toContain('Omitted 50 packages (limit 150)');
  });
});

describe('whitespace-only and duplicate manifests', () => {
  it('whitespace-only requirements.txt gives the empty result (Req 8.6)', async () => {
    const fetch = vi.fn(notFound);
    const r = await audit('  \n\t\r\n   \n', 'requirements.txt', deps(fetch));
    expect(r.packages).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.summary).toEqual({ alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('whitespace-only package.json does not throw and yields no packages', async () => {
    const r = await audit('   \n ', 'package.json', deps(notFound));
    expect(r.packages).toEqual([]);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it('a name listed twice appears twice and the summary counts both (Req 8.2)', async () => {
    const r = await audit('nose\nNose\n', 'requirements.txt', deps(makeFixtureFetch(loader)));
    expect(r.packages.map((p) => p.entry.name)).toEqual(['nose', 'nose']);
    const total = r.summary.alive + r.summary.adrift + r.summary.wreck + r.summary.unknown;
    expect(total).toBe(2);
    expect(r.summary.wreck).toBe(2);
  });
});

describe('cache use (Req 7.5, 7.6)', () => {
  const NOSE_URL = 'https://pypi.org/pypi/nose/json';

  it('serves a fresh cache entry without any network request', async () => {
    const body = JSON.stringify(await loader('fixtures/pypi/nose.json'));
    const fetch = vi.fn(notFound);
    const r = await audit('nose', 'requirements.txt', deps(fetch, memoryCache({ [NOSE_URL]: body })));
    expect(fetch.mock.calls.map((c) => c[0])).not.toContain(NOSE_URL);
    expect(r.packages[0].state).toBe('wreck');
  });

  it('stores a fetched registry response with the 24 h TTL', async () => {
    const cache = memoryCache();
    await audit('nose', 'requirements.txt', deps(makeFixtureFetch(loader), cache));
    expect(CACHE_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(cache.sets).toContainEqual([NOSE_URL, CACHE_TTL_MS]);
  });
});

describe('failure isolation (Req 7.1)', () => {
  it('one rejecting request makes only that package unknown', async () => {
    const inner = makeFixtureFetch(loader);
    const fetch: FetchFn = (url, init) =>
      url === 'https://pypi.org/pypi/nose/json'
        ? Promise.reject(new TypeError('socket hang up'))
        : inner(url, init);
    const r = await audit('nose\npytest\n', 'requirements.txt', deps(fetch));
    const byName = Object.fromEntries(r.packages.map((p) => [p.entry.name, p.state]));
    expect(byName['nose']).toBe('unknown');
    expect(byName['pytest']).not.toBe('unknown');
  });

  it('a package with no fixture is unknown and the audit still resolves', async () => {
    const r = await audit('no-such-package-xyz\npytest\n', 'requirements.txt', deps(makeFixtureFetch(loader)));
    expect(r.packages[0].state).toBe('unknown');
    expect(r.packages[0].evidence.length).toBeGreaterThan(0);
    expect(r.packages[1].state).not.toBe('unknown');
  });
});
