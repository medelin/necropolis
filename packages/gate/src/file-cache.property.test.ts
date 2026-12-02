// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { makeFileCache } from './file-cache.js';

// Feature: mcp-gate, Property 8: Cache round-trip within TTL
// **Validates: Requirements 6.1, 6.2**

const TTL = 24 * 60 * 60 * 1000;

describe('Property 8: Cache round-trip within TTL', () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'necropolis-fcp-'));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('returns exactly the stored body for any elapsed time below the TTL, and a miss from the TTL on', () => {
    let run = 0;
    fc.assert(
      fc.property(
        fc.webUrl(),
        fc.string({ maxLength: 300 }),
        fc.integer({ min: 0, max: 2_000_000_000_000 }),
        fc.integer({ min: 0, max: TTL - 1 }),
        fc.integer({ min: 0, max: 5 * TTL }),
        (url, body, start, within, beyond) => {
          let now = start;
          const cache = makeFileCache(join(root, `r${run++}`), { now: () => now });
          cache.set(url, body, TTL);
          now = start + within;
          expect(cache.get(url)).toBe(body);
          now = start + TTL + beyond;
          expect(cache.get(url)).toBeUndefined();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('keeps entries for different URLs apart and lets a later set replace an earlier one', () => {
    let run = 0;
    fc.assert(
      fc.property(fc.webUrl(), fc.webUrl(), fc.string(), fc.string(), (a, b, bodyA, bodyB) => {
        fc.pre(a !== b);
        const cache = makeFileCache(join(root, `s${run++}`), { now: () => 1_000 });
        cache.set(a, bodyA, TTL);
        cache.set(b, bodyB, TTL);
        expect(cache.get(a)).toBe(bodyA);
        expect(cache.get(b)).toBe(bodyB);
        cache.set(a, bodyB, TTL);
        expect(cache.get(a)).toBe(bodyB);
      }),
      { numRuns: 100 },
    );
  });
});
