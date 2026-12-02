// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSessionCache } from './cache';

const H = 60 * 60 * 1000;
const TTL = 24 * H;
const URL_A = 'https://pypi.org/pypi/flask/json';

function clockAt(start: number) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe('makeSessionCache', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('returns a fresh entry without any fetch', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const cache = makeSessionCache(clockAt(1000));
    cache.set(URL_A, 'body', TTL);
    expect(cache.get(URL_A)).toBe('body');
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('treats an entry of exactly 24 h as absent', () => {
    const clock = clockAt(1000);
    const cache = makeSessionCache(clock);
    cache.set(URL_A, 'body', TTL);
    clock.advance(TTL);
    expect(cache.get(URL_A)).toBeUndefined();
  });

  it('returns an entry at 23 h 59 min', () => {
    const clock = clockAt(1000);
    const cache = makeSessionCache(clock);
    cache.set(URL_A, 'body', TTL);
    clock.advance(TTL - 60 * 1000);
    expect(cache.get(URL_A)).toBe('body');
  });

  it('writes the sessionStorage mirror and reads it from a new cache', () => {
    const clock = clockAt(1000);
    makeSessionCache(clock).set(URL_A, 'body', TTL);
    expect(sessionStorage.getItem(URL_A)).not.toBeNull();
    expect(makeSessionCache(clock).get(URL_A)).toBe('body');
  });

  it('ignores an expired mirror entry in a new cache', () => {
    const clock = clockAt(1000);
    makeSessionCache(clock).set(URL_A, 'body', TTL);
    clock.advance(TTL);
    expect(makeSessionCache(clock).get(URL_A)).toBeUndefined();
  });

  it('falls back to memory silently when sessionStorage throws', () => {
    const boom = () => {
      throw new Error('denied');
    };
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(boom);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(boom);
    const cache = makeSessionCache(clockAt(1000));
    expect(() => cache.set(URL_A, 'body', TTL)).not.toThrow();
    expect(cache.get(URL_A)).toBe('body');
    expect(cache.get('https://registry.npmjs.org/none')).toBeUndefined();
  });
});
