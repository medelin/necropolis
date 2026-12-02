// SPDX-License-Identifier: AGPL-3.0-only

import type { FixtureLoader } from './fixture-fetch.js';

/** Injected fetch — same signature as the WHATWG Fetch API. */
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** Injected clock — returns epoch milliseconds. */
export interface Clock {
  now(): number;
}

/** Injected cache — 24-hour TTL store keyed by URL. */
export interface Cache {
  get(url: string): string | undefined;
  set(url: string, body: string, ttlMs: number): void;
}

/** All host-provided dependencies passed to audit(). */
export interface CoreDeps {
  fetch: FetchFn;
  clock: Clock;
  cache: Cache;
  fixtureMode?: boolean; // override fetch with fixture adapter
  /** Reads a fixture by repo-root-relative path; required when `fixtureMode` is true. Supplied by Node hosts. */
  fixtureLoader?: FixtureLoader;
  /** Parsed `data/successors.json`, injected by hosts that cannot import it (browser). */
  successors?: unknown;
}

/** Cache TTL for registry responses: 24 hours, per the data-source budget. */
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface RegistryData {
  latestVersion: string;
  latestPublishedAt: string;      // ISO 8601
  pinnedYanked?: boolean;         // PyPI only
  yankReason?: string;
  deprecated?: string;            // npm: deprecated message for latest
  deprecatedPinned?: string;      // npm: deprecated message for pinned version
  isInactive?: boolean;           // PyPI classifier 7-Inactive
  repositoryUrl?: string;
  vulnerabilities?: string[];     // advisory IDs from OSV batch
}
