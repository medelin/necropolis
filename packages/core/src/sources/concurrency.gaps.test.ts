// SPDX-License-Identifier: AGPL-3.0-only
// Gap tests for makeLimitedFetch: rejections must free their slot.
// Validates: Requirements 7.1, 7.2

import { describe, expect, it } from 'vitest';
import { makeLimitedFetch } from './concurrency.js';

describe('makeLimitedFetch failure paths', () => {
  it('a rejecting request frees its slot so queued requests still run', async () => {
    let active = 0;
    let peak = 0;
    const fetch = makeLimitedFetch(async (url) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active -= 1;
      if (url.endsWith('/bad')) throw new Error('boom');
      return new Response('ok');
    }, 2);

    const results = await Promise.allSettled(
      ['bad', 'bad', 'a', 'b', 'bad', 'c'].map((n) => fetch(`https://x.test/${n}`)),
    );
    expect(results.map((r) => r.status)).toEqual([
      'rejected', 'rejected', 'fulfilled', 'fulfilled', 'rejected', 'fulfilled',
    ]);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('a limit of 1 runs requests strictly one at a time', async () => {
    let active = 0;
    let peak = 0;
    const fetch = makeLimitedFetch(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active -= 1;
      return new Response('ok');
    }, 1);
    await Promise.all(Array.from({ length: 5 }, (_, i) => fetch(`https://x.test/${i}`)));
    expect(peak).toBe(1);
  });
});
