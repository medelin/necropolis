// SPDX-License-Identifier: AGPL-3.0-only

import type { CoreDeps } from "./types.js";
import { CACHE_TTL_MS } from "./types.js";
import type { Entry, Ecosystem } from "../parsers/types.js";
import type { EvidenceItem } from "../scoring/scorer.js";

/** OSV ecosystem name per entry ecosystem ("pypi" → "PyPI", "npm" → "npm"). */
const OSV_ECOSYSTEM: Record<Ecosystem, string> = {
  pypi: "PyPI",
  npm: "npm",
};

const BATCH_URL = "https://api.osv.dev/v1/querybatch";

/**
 * Full result of an OSV batch lookup: the advisories map keyed by
 * `<ecosystem>:<name>` (e.g. `pypi:requests`, `npm:left-pad`), the set of
 * keys whose advisory status is `unknown` (batch failure), and every
 * `EvidenceItem` collected on the way.
 */
export interface OsvLookupResult {
  advisories: Map<string, string[]>;
  unknownStatus: Set<string>;
  evidence: EvidenceItem[];
}

// ---------------------------------------------------------------------------
// Loose shapes of the OSV API responses (only the fields we read).
// ---------------------------------------------------------------------------

interface OsvBatchQuery {
  package: { name: string; ecosystem: string };
  version: string;
}

interface OsvBatchRequest {
  queries: OsvBatchQuery[];
}

interface OsvVulnRef {
  id?: string;
}

interface OsvBatchResponse {
  results?: Array<{ vulns?: OsvVulnRef[] } | undefined>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function nowIso(deps: CoreDeps): string {
  return new Date(deps.clock.now()).toISOString();
}

/** Map key for an entry: `<ecosystem>:<name>`, e.g. `pypi:requests`. */
function entryKey(entry: Pick<Entry, "ecosystem" | "name">): string {
  return `${entry.ecosystem}:${entry.name}`;
}

/**
 * Canonicalise a JSON value by recursively sorting object keys, producing a
 * stable string suitable for hashing the querybatch body (the URL alone is
 * not a unique cache key — the body determines the response).
 */
function canonicalizeJson(value: unknown): string {
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalizeJson).join(",") + "]";
  }
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return (
      "{" +
      keys
        .map(
          (k) =>
            JSON.stringify(k) +
            ":" +
            canonicalizeJson((value as Record<string, unknown>)[k])
        )
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

/** Hex SHA-256 digest of `text` via the Web Crypto API. */
async function sha256Hex(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(text)
  );
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ---------------------------------------------------------------------------
// Batch query
// ---------------------------------------------------------------------------

function isBatchResponse(value: unknown): value is OsvBatchResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { results?: unknown }).results)
  );
}

/**
 * Query OSV.dev for known vulnerabilities of every pinned package in one
 * batch request (Req 5.1–5.4).
 *
 * Unpinned packages are skipped with an evidence item (no pinned version to
 * scan).  On any batch failure (network error, non-OK HTTP, invalid JSON)
 * every queried package is marked `unknown` in `unknownStatus` with empty
 * advisory arrays, an evidence item describes the failure, and the error
 * never propagates.
 */
export async function fetchOsvDataDetailed(
  entries: Entry[],
  deps: CoreDeps
): Promise<OsvLookupResult> {
  const evidence: EvidenceItem[] = [];
  const advisories = new Map<string, string[]>();
  const unknownStatus = new Set<string>();

  // Partition: pinned entries become queries, unpinned get evidence.
  const queries: OsvBatchQuery[] = [];
  const keys: string[] = [];
  for (const entry of entries) {
    if (entry.pinnedVersion === undefined) {
      evidence.push({
        fact: `No pinned version available for ${entry.name} (${entry.ecosystem}); vulnerability scanning skipped`,
        source_url: BATCH_URL,
        observed_at: nowIso(deps),
      });
      continue;
    }
    queries.push({
      package: { name: entry.name, ecosystem: OSV_ECOSYSTEM[entry.ecosystem] },
      version: entry.pinnedVersion,
    });
    keys.push(entryKey(entry));
  }

  if (queries.length === 0) {
    return { advisories, unknownStatus, evidence };
  }

  const body: OsvBatchRequest = { queries };
  const canonical = canonicalizeJson(body);
  const bodyHash = await sha256Hex(canonical);
  // The URL alone is not unique: the cache key incorporates the body hash.
  const cacheKey = `${BATCH_URL}#${bodyHash}`;
  const bodyText = JSON.stringify(body);

  const cached = deps.cache.get(cacheKey);
  let doc: OsvBatchResponse | null = null;

  if (cached !== undefined) {
    try {
      const parsed: unknown = JSON.parse(cached);
      if (isBatchResponse(parsed)) doc = parsed;
    } catch {
      // Corrupt cache entry — fall through and refetch.
    }
  }

  if (doc === null) {
    let response: Response;
    try {
      response = await deps.fetch(BATCH_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: bodyText,
      });
    } catch (err) {
      evidence.push({
        fact: `OSV querybatch request failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
        source_url: BATCH_URL,
        observed_at: nowIso(deps),
      });
      for (const key of keys) {
        unknownStatus.add(key);
        advisories.set(key, []);
      }
      return { advisories, unknownStatus, evidence };
    }

    if (!response.ok) {
      evidence.push({
        fact: `OSV querybatch returned HTTP ${response.status}`,
        source_url: BATCH_URL,
        observed_at: nowIso(deps),
      });
      for (const key of keys) {
        unknownStatus.add(key);
        advisories.set(key, []);
      }
      return { advisories, unknownStatus, evidence };
    }

    let text: string;
    try {
      text = await response.text();
      const parsed: unknown = JSON.parse(text);
      if (!isBatchResponse(parsed)) throw new Error("unexpected shape");
      doc = parsed;
    } catch {
      evidence.push({
        fact: "OSV querybatch response could not be parsed as JSON",
        source_url: BATCH_URL,
        observed_at: nowIso(deps),
      });
      for (const key of keys) {
        unknownStatus.add(key);
        advisories.set(key, []);
      }
      return { advisories, unknownStatus, evidence };
    }

    deps.cache.set(cacheKey, text, CACHE_TTL_MS);
  }

  // Map response elements (in order, matching the queries array) to keys.
  const results = doc.results ?? [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const ids = (results[i]?.vulns ?? [])
      .map((v) => v.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    advisories.set(key, ids);
    if (ids.length > 0) {
      const entry = entries.find((e) => entryKey(e) === key);
      evidence.push({
        fact: `OSV reports ${ids.length} advisory${
          ids.length === 1 ? "" : "ies"
        } for ${entry?.name ?? key} ${entry?.pinnedVersion ?? ""}: ${ids.join(
          ", "
        )}`,
        source_url: BATCH_URL,
        observed_at: nowIso(deps),
      });
    }
  }

  return { advisories, unknownStatus, evidence };
}

/**
 * Convenience wrapper with the exact signature from the design: returns just
 * the advisories map keyed by `<ecosystem>:<name>`.  Callers that need the
 * evidence trail or the unknown-status set (e.g. `audit()`) use
 * `fetchOsvDataDetailed` instead.
 */
export async function fetchOsvData(
  entries: Entry[],
  deps: CoreDeps
): Promise<Map<string, string[]>> {
  return (await fetchOsvDataDetailed(entries, deps)).advisories;
}

// ---------------------------------------------------------------------------
// Advisory detail (lazy)
// ---------------------------------------------------------------------------

/**
 * Fetch the detail document of a single OSV advisory, lazily, via
 * `GET https://api.osv.dev/v1/vulns/<id>` (Req 5.5).
 *
 * Failures (network error, non-OK HTTP, invalid JSON) never propagate: an
 * evidence item is pushed to the optional `evidence` array and `null` is
 * returned.
 */
export async function fetchOsvVulnDetail(
  id: string,
  deps: CoreDeps,
  evidence: EvidenceItem[] = []
): Promise<unknown> {
  // The advisory id comes straight from an OSV/registry response and is
  // therefore untrusted: percent-encode it so it can neither inject path
  // segments, query strings, nor whitespace into the request URL.
  const url = `https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`;

  const cached = deps.cache.get(url);
  if (cached !== undefined) {
    try {
      return JSON.parse(cached) as unknown;
    } catch {
      // Corrupt cache entry — fall through and refetch.
    }
  }

  let response: Response;
  try {
    response = await deps.fetch(url, {
      headers: { Accept: "application/json" },
    });
  } catch (err) {
    evidence.push({
      fact: `OSV advisory request for ${id} failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  if (!response.ok) {
    evidence.push({
      fact: `OSV advisory ${id} returned HTTP ${response.status}`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  let body: string;
  let doc: unknown;
  try {
    body = await response.text();
    doc = JSON.parse(body) as unknown;
  } catch {
    evidence.push({
      fact: `OSV advisory response for ${id} could not be parsed as JSON`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  deps.cache.set(url, body, CACHE_TTL_MS);
  return doc;
}
