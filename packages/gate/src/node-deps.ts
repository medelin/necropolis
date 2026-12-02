// SPDX-License-Identifier: AGPL-3.0-only
// Node CoreDeps factory. Fixture mode and Node fetch/clock only; the live file cache arrives in task 7.
//
// Fixture location: in fixture mode the Core serves responses through its own
// fixture adapter, which resolves `fixtures/` and `data/` from the Core module's
// own URL (import.meta.url), never from process.cwd(). The gate can therefore be
// started from any working directory.

import type { Cache, Clock, CoreDeps } from '@necropolis/core';

export interface NodeDepsOptions {
  env?: Record<string, string | undefined>;
  /** Replaces the system clock. Tests set it to the fixture capturedAt. */
  clock?: Clock;
}

/** A cache that never stores anything. */
export function makeNoopCache(): Cache {
  return {
    get: () => undefined,
    set: () => {},
  };
}

export function isFixtureMode(env: Record<string, string | undefined>): boolean {
  return env['NECROPOLIS_FIXTURES'] === '1';
}

export function makeNodeDeps(options?: NodeDepsOptions): CoreDeps {
  const env = options?.env ?? process.env;
  const deps: CoreDeps = {
    fetch: (url, init) => fetch(url, init),
    clock: options?.clock ?? { now: () => Date.now() },
    cache: makeNoopCache(),
  };
  if (isFixtureMode(env)) deps.fixtureMode = true;
  return deps;
}
