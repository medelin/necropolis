// SPDX-License-Identifier: AGPL-3.0-only
// Node CoreDeps factory. Fixture mode and Node fetch/clock only; the live file cache arrives in task 7.
//
// Fixture location: in fixture mode the Core serves responses through its own
// fixture adapter, fed by the node:fs loader below. The loader resolves
// `fixtures/` from this module's own URL (import.meta.url), never from
// process.cwd(), so the gate can be started from any working directory.
// Core has no default file loader (it must also run in a browser bundle).

import { readFile } from 'node:fs/promises';
import type { Cache, Clock, CoreDeps, FixtureLoader } from '@necropolis/core';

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

// packages/gate/src → repo root is three levels up.
const REPO_ROOT = new URL('../../../', import.meta.url);

/** Reads a recorded fixture (repo-root-relative path) with node:fs. */
export const nodeFixtureLoader: FixtureLoader = async (fixturePath) =>
  JSON.parse(await readFile(new URL(fixturePath, REPO_ROOT), 'utf8')) as unknown;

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
  if (isFixtureMode(env)) {
    deps.fixtureMode = true;
    deps.fixtureLoader = nodeFixtureLoader;
  }
  return deps;
}
