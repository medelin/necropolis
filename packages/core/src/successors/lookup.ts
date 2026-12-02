// SPDX-License-Identifier: AGPL-3.0-only

import type { Successor } from '../scoring/scorer.js';
import { safeRegistryUrl } from '../sources/safe-url.js';

/**
 * Successor suggestions, keyed by the package they succeed.
 *
 * Source of truth: `data/successors.json` at the repository root.
 *
 * JSON shape (envelope form, the canonical on-disk format):
 *
 * ```json
 * {
 *   "successors": {
 *     "<package>": { "name": "<successor>", "source_url": "https://..." }
 *   }
 * }
 * ```
 *
 * A plain map (the inner object alone, without the `"successors"`
 * envelope) is also accepted, which is what a browser host passes
 * after `JSON.parse`-ing the file it fetched. Every entry must carry a
 * real `source_url`; entries without one are dropped rather than
 * trusted.
 *
 * The core package stays pure: `successorsFromJson` works on injected
 * data alone. `loadSuccessors` only reads the file in host contexts
 * that can (Node under Vitest, via dynamic import from the module's
 * location four directories up to the repository root); in the browser
 * the host injects the parsed JSON as `source`.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function coerceSuccessor(key: string, raw: unknown): Successor | null {
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const sourceUrl =
    typeof raw.source_url === 'string' ? raw.source_url.trim() : '';
  // The source URL is registry/curated-file supplied, hence untrusted:
  // accept only clean, canonical absolute http(s) URLs.
  const safe = safeRegistryUrl(sourceUrl);
  if (!key.trim() || !name || safe === undefined) return null;
  return { name, source_url: safe };
}

/**
 * Build the successors map from already-parsed JSON. Accepts either the
 * envelope form `{ successors: { ... } }` or a plain package-keyed map.
 * Unknown, malformed, or source-less entries are skipped; never throws.
 */
export function successorsFromJson(data: unknown): Map<string, Successor> {
  const map = new Map<string, Successor>();
  if (!isRecord(data)) return map;
  const container = isRecord(data.successors) ? data.successors : data;
  if (!isRecord(container)) return map;
  for (const [key, raw] of Object.entries(container)) {
    const successor = coerceSuccessor(key, raw);
    if (successor) map.set(key, successor);
  }
  return map;
}

let cached: Map<string, Successor> | null = null;

/**
 * Load the successors map.
 *
 * - `source` given (browser host, tests): use that parsed JSON directly.
 * - no `source` (Node hosts): dynamically import the repository-root
 *   `data/successors.json`. The result is cached; every call returns a
 *   fresh copy so callers cannot corrupt the cache.
 * - anything goes wrong (no file, bundler cannot resolve, bad shape):
 *   return an empty map, never throw.
 */
export async function loadSuccessors(
  source?: unknown,
): Promise<Map<string, Successor>> {
  if (source !== undefined) return successorsFromJson(source);
  if (cached === null) {
    try {
      const url = new URL('../../../../data/successors.json', import.meta.url);
      const mod = (await import(url.href, { with: { type: 'json' } })) as {
        default?: unknown;
      };
      cached = successorsFromJson(mod.default);
    } catch {
      cached = new Map();
    }
  }
  return new Map(cached);
}
