// SPDX-License-Identifier: AGPL-3.0-only

import type { Cache, Clock } from '@necropolis/core';
import { systemClock } from './clock';

/** 24 hours, the browser cache budget. Core calls pass the same value. */
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

interface Entry {
  body: string;
  storedAt: number;
  ttlMs: number;
}

function isEntry(value: unknown): value is Entry {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.body === 'string' &&
    typeof v.storedAt === 'number' &&
    typeof v.ttlMs === 'number'
  );
}

/** An entry whose age is the TTL or more counts as absent. */
function isFresh(entry: Entry, now: number): boolean {
  return now - entry.storedAt < entry.ttlMs;
}

/** sessionStorage, or undefined when the browser refuses access to it. */
function getStorage(): Storage | undefined {
  try {
    return globalThis.sessionStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Cache for live mode: in-memory Map plus a sessionStorage mirror keyed by URL.
 * Freshness is checked against the injected clock. Any sessionStorage failure
 * (access denied, quota, corrupt data) degrades silently to memory only.
 */
export function makeSessionCache(clock: Clock = systemClock): Cache {
  const memory = new Map<string, Entry>();

  return {
    get(url: string): string | undefined {
      const now = clock.now();

      const inMemory = memory.get(url);
      if (inMemory !== undefined) {
        if (isFresh(inMemory, now)) return inMemory.body;
        memory.delete(url);
      }

      try {
        const storage = getStorage();
        const raw = storage?.getItem(url);
        if (raw == null) return undefined;
        const parsed: unknown = JSON.parse(raw);
        if (isEntry(parsed) && isFresh(parsed, now)) {
          memory.set(url, parsed);
          return parsed.body;
        }
        storage?.removeItem(url);
      } catch {
        // memory-only fallback, no user-facing error
      }
      return undefined;
    },

    set(url: string, body: string, ttlMs: number = DEFAULT_TTL_MS): void {
      const entry: Entry = { body, storedAt: clock.now(), ttlMs };
      memory.set(url, entry);
      try {
        getStorage()?.setItem(url, JSON.stringify(entry));
      } catch {
        // memory-only fallback, no user-facing error
      }
    },
  };
}
