// SPDX-License-Identifier: AGPL-3.0-only
// Copy of packages/gate/src/file-cache.ts (design: each package keeps its own small Node glue).
// Node-only (node:fs, node:os, node:crypto). Core's Cache interface is synchronous,
// so this module uses the synchronous fs API.

import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Cache, Clock } from '@necropolis/core';

/** A Cache that also reports whether the cache directory is usable. */
export interface FileCache extends Cache {
  /** false when the directory could not be created and this cache is a no-op. */
  readonly available: boolean;
  /** Human-readable reason, present only when `available` is false. */
  readonly note?: string;
}

interface Entry {
  url: string;
  storedAt: number;
  ttlMs: number;
  body: string;
}

const SYSTEM_CLOCK: Clock = { now: () => Date.now() };

export function defaultCacheDir(): string {
  return join(homedir(), '.cache', 'necropolis');
}

function fileNameFor(url: string): string {
  return `${createHash('sha256').update(url).digest('hex')}.json`;
}

function isEntry(value: unknown): value is Entry {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e['url'] === 'string' &&
    typeof e['storedAt'] === 'number' &&
    Number.isFinite(e['storedAt']) &&
    typeof e['ttlMs'] === 'number' &&
    Number.isFinite(e['ttlMs']) &&
    typeof e['body'] === 'string'
  );
}

/**
 * Creates a file-backed Cache. If the directory cannot be created, returns a
 * no-op cache with `available: false` and a `note` the caller can surface.
 */
export function makeFileCache(cacheDir?: string, clock: Clock = SYSTEM_CLOCK): FileCache {
  const dir = cacheDir ?? defaultCacheDir();
  try {
    mkdirSync(dir, { recursive: true });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      available: false,
      note: `cache directory ${dir} is unusable (${reason}); continuing without cache`,
      get: () => undefined,
      set: () => {},
    };
  }

  return {
    available: true,
    get(url: string): string | undefined {
      try {
        const parsed: unknown = JSON.parse(readFileSync(join(dir, fileNameFor(url)), 'utf8'));
        if (!isEntry(parsed) || parsed.url !== url) return undefined;
        const age = clock.now() - parsed.storedAt;
        if (age < 0 || age >= parsed.ttlMs) return undefined;
        return parsed.body;
      } catch {
        return undefined;
      }
    },
    set(url: string, body: string, ttlMs: number): void {
      const finalPath = join(dir, fileNameFor(url));
      const tmpPath = `${finalPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      const entry: Entry = { url, storedAt: clock.now(), ttlMs, body };
      try {
        writeFileSync(tmpPath, JSON.stringify(entry), 'utf8');
        renameSync(tmpPath, finalPath);
      } catch {
        try {
          unlinkSync(tmpPath);
        } catch {
          // nothing to clean up
        }
      }
    },
  };
}
