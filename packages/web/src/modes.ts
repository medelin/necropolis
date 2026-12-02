// SPDX-License-Identifier: AGPL-3.0-only

import { makeFixtureFetch } from '@necropolis/core';
import type { CoreDeps, FixtureLoader } from '@necropolis/core';
import successorsData from '../../../data/successors.json';

/**
 * Capture_Date of the bundled fixtures: the newest `capturedAt` among the files
 * in `fixtures/`. Sample mode computes package age relative to this instant.
 */
export const SAMPLE_CAPTURED_AT = '2026-12-02T10:59:00.560Z';

// Lazy, bundled at build time. Keys look like '../../../fixtures/pypi/flask.json'.
const fixtureModules = import.meta.glob('../../../fixtures/**/*.json', {
  import: 'default',
}) as Record<string, () => Promise<unknown>>;

/** Loads a fixture by its repo-root-relative path (e.g. 'fixtures/pypi/flask.json'). */
export const fixtureLoader: FixtureLoader = async (fixturePath: string) => {
  const load = fixtureModules[`../../../${fixturePath}`];
  if (!load) throw new Error(`No bundled fixture: ${fixturePath}`);
  return load();
};

/** Sample mode: fixture fetch, fixed clock at the Capture_Date, no-op cache. */
export function sampleDeps(): CoreDeps {
  const fixedNow = Date.parse(SAMPLE_CAPTURED_AT);
  return {
    fetch: makeFixtureFetch(fixtureLoader),
    clock: { now: () => fixedNow },
    cache: {
      get: () => undefined,
      set: () => undefined,
    },
    successors: successorsData,
  };
}
