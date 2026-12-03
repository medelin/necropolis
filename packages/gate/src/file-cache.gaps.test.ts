// SPDX-License-Identifier: AGPL-3.0-only
// Gap tests for the gate file cache: clock skew, zero TTL, per-entry TTL,
// URL mismatch, overwrite, unusable directory after creation.
// Uses temporary directories only; no network.

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeFileCache } from './file-cache.js';

const URL_A = 'https://registry.npmjs.org/left-pad';
const TTL = 24 * 60 * 60 * 1000;

function fileFor(dir: string, url: string): string {
  return join(dir, `${createHash('sha256').update(url).digest('hex')}.json`);
}

describe('makeFileCache gaps', () => {
  let root: string;
  let dir: string;
  let now: number;
  const clock = { now: () => now };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'necropolis-fcg-'));
    dir = join(root, 'cache');
    now = 5_000_000;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('misses when the clock moved before the stored time', () => {
    const cache = makeFileCache(dir, clock);
    cache.set(URL_A, 'body', TTL);
    now -= 1;
    expect(cache.get(URL_A)).toBeUndefined();
  });

  it('misses immediately for a zero TTL', () => {
    const cache = makeFileCache(dir, clock);
    cache.set(URL_A, 'body', 0);
    expect(cache.get(URL_A)).toBeUndefined();
  });

  it('honours the TTL stored with the entry, not a fixed 24 h', () => {
    const cache = makeFileCache(dir, clock);
    cache.set(URL_A, 'short', 1000);
    now += 999;
    expect(cache.get(URL_A)).toBe('short');
    now += 1;
    expect(cache.get(URL_A)).toBeUndefined();
  });

  it('misses when the file holds an entry for a different URL', () => {
    const cache = makeFileCache(dir, clock);
    writeFileSync(
      fileFor(dir, URL_A),
      JSON.stringify({ url: 'https://evil.test/', storedAt: now, ttlMs: TTL, body: 'x' }),
      'utf8',
    );
    expect(cache.get(URL_A)).toBeUndefined();
  });

  it('an overwrite replaces the body and restarts the TTL', () => {
    const cache = makeFileCache(dir, clock);
    cache.set(URL_A, 'old', TTL);
    now += TTL - 1;
    cache.set(URL_A, 'new', TTL);
    now += TTL - 1;
    expect(cache.get(URL_A)).toBe('new');
  });

  it('round-trips unicode bodies and very long URLs', () => {
    const cache = makeFileCache(dir, clock);
    const url = `https://pypi.org/pypi/${'a'.repeat(5000)}/json`;
    cache.set(url, '{"name":"\u00fcber \u65e5\u672c"}', TTL);
    expect(cache.get(url)).toBe('{"name":"\u00fcber \u65e5\u672c"}');
  });

  it('set does not throw when the directory has been removed', () => {
    const cache = makeFileCache(dir, clock);
    rmSync(dir, { recursive: true, force: true });
    expect(() => cache.set(URL_A, 'body', TTL)).not.toThrow();
    expect(cache.get(URL_A)).toBeUndefined();
  });
});
