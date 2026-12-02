// SPDX-License-Identifier: AGPL-3.0-only
// Node CoreDeps factory. Fixture mode (NECROPOLIS_FIXTURES=1) or live mode (Node fetch,
// system clock, file cache in ~/.cache/necropolis/, overridable with NECROPOLIS_CACHE_DIR).
//
// Fixture location: in fixture mode the Core serves responses through its own
// fixture adapter, fed by the node:fs loader below. The loader resolves
// `fixtures/` from this module's own URL (import.meta.url), never from
// process.cwd(), so the gate can be started from any working directory.
// Core has no default file loader (it must also run in a browser bundle).

import { readFile } from 'node:fs/promises';
import type { Cache, Clock, CoreDeps, FetchFn, FixtureLoader } from '@necropolis/core';
import { makeFileCache } from './file-cache.js';

export interface NodeDepsOptions {
  env?: Record<string, string | undefined>;
  /** Replaces the system clock. Tests set it to the fixture capturedAt. */
  clock?: Clock;
  /** Replaces the Node `fetch` in live mode. Tests inject a fake; never used in fixture mode. */
  fetch?: FetchFn;
  /** Per-request timeout in live mode. Default 4000 ms. */
  requestTimeoutMs?: number;
  /** Cache directory in live mode. Default: NECROPOLIS_CACHE_DIR, else ~/.cache/necropolis. */
  cacheDir?: string;
}

/** CoreDeps plus what only a Node host needs: Notes and a way to cancel in-flight requests. */
export interface NodeDeps extends CoreDeps {
  /** Notes to show the user (for example an unusable cache directory). */
  notes: string[];
  /** Aborts every request still in flight. Used by the hook-check deadline. */
  abort(): void;
}

/** Default per-request timeout of the live fetch. The hook has a 15 s limit; see hook-check.ts. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 4000;

/** A cache that never stores anything. */
export function makeNoopCache(): Cache {
  return {
    get: () => undefined,
    set: () => {},
  };
}

// packages/gate/src → repo root is three levels up.
const REPO_ROOT = new URL('../../../', import.meta.url);

/** Reads a recorded fixture (repo-root-relative path) with node:fs. */
export const nodeFixtureLoader: FixtureLoader = async (fixturePath) =>
  JSON.parse(await readFile(new URL(fixturePath, REPO_ROOT), 'utf8')) as unknown;

export function isFixtureMode(env: Record<string, string | undefined>): boolean {
  return env['NECROPOLIS_FIXTURES'] === '1';
}

export function makeNodeDeps(options?: NodeDepsOptions): NodeDeps {
  const env = options?.env ?? process.env;
  const clock: Clock = options?.clock ?? { now: () => Date.now() };
  const notes: string[] = [];
  const overall = new AbortController();
  const baseFetch: FetchFn = options?.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  // Live fetch: every request gets its own timeout and is cancelled by abort().
  // Core adds its own 10 s signal; AbortSignal.any keeps whichever fires first.
  const liveFetch: FetchFn = (url, init) => {
    const signals = [AbortSignal.timeout(timeoutMs), overall.signal];
    if (init?.signal) signals.push(init.signal);
    return baseFetch(url, { ...init, signal: AbortSignal.any(signals) });
  };

  const deps: NodeDeps = {
    fetch: liveFetch,
    clock,
    cache: makeNoopCache(),
    notes,
    abort: () => overall.abort(),
  };
  if (isFixtureMode(env)) {
    // Fixture mode: no FileCache is created, read or written (Req 6.5).
    deps.fixtureMode = true;
    deps.fixtureLoader = nodeFixtureLoader;
  } else {
    const dir = options?.cacheDir ?? (env['NECROPOLIS_CACHE_DIR'] || undefined);
    const cache = makeFileCache(dir, clock);
    deps.cache = cache;
    if (cache.note) notes.push(cache.note);
  }
  return deps;
}
