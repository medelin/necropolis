// SPDX-License-Identifier: AGPL-3.0-only
// Node CoreDeps factory for the MCP server, like the gate's: fixture mode on
// NECROPOLIS_FIXTURES=1, otherwise Node fetch, system clock and a file cache.
// Fixtures resolve from this module's URL (never process.cwd()).

import { readFile } from 'node:fs/promises';
import type { Cache, Clock, CoreDeps, FetchFn, FixtureLoader } from '@necropolis/core';
import { makeFileCache } from './file-cache.js';

export interface NodeDepsOptions {
  env?: Record<string, string | undefined>;
  clock?: Clock;
  fetch?: FetchFn;
  requestTimeoutMs?: number;
  cacheDir?: string;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 4000;

function noopCache(): Cache {
  return { get: () => undefined, set: () => {} };
}

// packages/mcp/src -> repo root is three levels up.
const REPO_ROOT = new URL('../../../', import.meta.url);

export const nodeFixtureLoader: FixtureLoader = async (fixturePath) =>
  JSON.parse(await readFile(new URL(fixturePath, REPO_ROOT), 'utf8')) as unknown;

export function makeNodeDeps(options?: NodeDepsOptions): CoreDeps & { notes: string[] } {
  const env = options?.env ?? process.env;
  const clock: Clock = options?.clock ?? { now: () => Date.now() };
  const baseFetch: FetchFn = options?.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const notes: string[] = [];

  const deps: CoreDeps & { notes: string[] } = {
    fetch: (url, init) => {
      const signals = [AbortSignal.timeout(timeoutMs)];
      if (init?.signal) signals.push(init.signal);
      return baseFetch(url, { ...init, signal: AbortSignal.any(signals) });
    },
    clock,
    cache: noopCache(),
    notes,
  };
  if (env['NECROPOLIS_FIXTURES'] === '1') {
    deps.fixtureMode = true;
    deps.fixtureLoader = nodeFixtureLoader;
  } else {
    const cache = makeFileCache(options?.cacheDir ?? (env['NECROPOLIS_CACHE_DIR'] || undefined), clock);
    deps.cache = cache;
    if (cache.note) notes.push(cache.note);
  }
  return deps;
}
