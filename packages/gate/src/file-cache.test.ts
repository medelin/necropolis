// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeFileCache } from './file-cache.js';

const URL_A = 'https://pypi.org/pypi/nose/json';
const TTL = 24 * 60 * 60 * 1000;

function fileFor(dir: string, url: string): string {
  return join(dir, `${createHash('sha256').update(url).digest('hex')}.json`);
}

describe('makeFileCache', () => {
  let root: string;
  let dir: string;
  let now: number;
  const clock = { now: () => now };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'necropolis-fc-'));
    dir = join(root, 'cache');
    now = 1_000_000;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('hits within 24 hours and stores { url, storedAt, ttlMs, body }', () => {
    const cache = makeFileCache(dir, clock);
    expect(cache.available).toBe(true);
    cache.set(URL_A, 'body-a', TTL);
    now += TTL - 1;
    expect(cache.get(URL_A)).toBe('body-a');
    expect(JSON.parse(readFileSync(fileFor(dir, URL_A), 'utf8'))).toEqual({
      url: URL_A,
      storedAt: 1_000_000,
      ttlMs: TTL,
      body: 'body-a',
    });
  });

  it('misses at exactly 24 hours', () => {
    const cache = makeFileCache(dir, clock);
    cache.set(URL_A, 'body-a', TTL);
    now += TTL;
    expect(cache.get(URL_A)).toBeUndefined();
  });

  it('misses for an unknown URL', () => {
    expect(makeFileCache(dir, clock).get(URL_A)).toBeUndefined();
  });

  it('treats a corrupt file as a miss', () => {
    const cache = makeFileCache(dir, clock);
    writeFileSync(fileFor(dir, URL_A), '{not json', 'utf8');
    expect(cache.get(URL_A)).toBeUndefined();
    writeFileSync(fileFor(dir, URL_A), JSON.stringify({ url: URL_A, body: 1 }), 'utf8');
    expect(cache.get(URL_A)).toBeUndefined();
  });

  it('falls back to a no-op cache when the directory cannot be created', () => {
    const blocker = join(root, 'file');
    writeFileSync(blocker, 'x');
    const cache = makeFileCache(join(blocker, 'sub'), clock);
    expect(cache.available).toBe(false);
    expect(cache.note).toContain('continuing without cache');
    cache.set(URL_A, 'body-a', TTL);
    expect(cache.get(URL_A)).toBeUndefined();
  });

  it('never lets a partial .tmp file shadow a valid entry', () => {
    const cache = makeFileCache(dir, clock);
    cache.set(URL_A, 'good', TTL);
    writeFileSync(`${fileFor(dir, URL_A)}.1234.deadbeef.tmp`, '{"url":"', 'utf8');
    expect(cache.get(URL_A)).toBe('good');
  });

  it('treats a lone .tmp file as a miss and a successful write leaves no new .tmp file', () => {
    const cache = makeFileCache(dir, clock);
    writeFileSync(`${fileFor(dir, URL_A)}.1.aa.tmp`, '{}', 'utf8');
    expect(cache.get(URL_A)).toBeUndefined();
    cache.set('https://registry.npmjs.org/ms', 'b', TTL);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toHaveLength(1);
  });
});
