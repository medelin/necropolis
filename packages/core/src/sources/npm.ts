// SPDX-License-Identifier: AGPL-3.0-only

import type { CoreDeps, RegistryData } from "./types.js";
import { CACHE_TTL_MS } from "./types.js";
import type { EvidenceItem } from "../scoring/scorer.js";
import { safeRegistryUrl } from "./safe-url.js";

/**
 * Full result of an npm registry lookup: the extracted `RegistryData` (or
 * `null` when the package could not be resolved) plus every `EvidenceItem`
 * collected on the way — 404s, network failures, and observed release facts.
 */
export interface NpmLookupResult {
  data: RegistryData | null;
  evidence: EvidenceItem[];
}

// ---------------------------------------------------------------------------
// Loose shapes of the npm registry responses (only the fields we read).
// ---------------------------------------------------------------------------

/** `/latest` version manifest. */
interface NpmLatestDoc {
  name?: string;
  version?: string;
  /** Deprecation message sits at the top level of the version manifest. */
  deprecated?: string;
  repository?: { url?: string } | string;
}

/** Full packument: `/<name>` document with the `time` map. */
interface NpmFullDoc {
  name?: string;
  "dist-tags"?: { latest?: string };
  versions?: Record<string, { deprecated?: string }>;
  time?: Record<string, string>;
  repository?: { url?: string } | string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function nowIso(deps: CoreDeps): string {
  return new Date(deps.clock.now()).toISOString();
}

/**
 * Fetch an npm registry document via the injected fetch + cache, or `null`
 * when the request fails for any reason (404, other HTTP error, network
 * error, invalid JSON).  Every failure appends an evidence item; the error
 * never propagates (Req 4.4, 4.5).
 */
async function fetchJsonDoc<T>(
  url: string,
  deps: CoreDeps,
  evidence: EvidenceItem[]
): Promise<T | null> {
  const cached = deps.cache.get(url);
  if (cached !== undefined) {
    try {
      return JSON.parse(cached) as T;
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
      fact: `npm registry request for ${url} failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  if (response.status === 404) {
    evidence.push({
      fact: `npm registry returned 404 Not Found for ${url}`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  if (!response.ok) {
    evidence.push({
      fact: `npm registry returned HTTP ${response.status} for ${url}`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  let body: string;
  let doc: T;
  try {
    body = await response.text();
    doc = JSON.parse(body) as T;
  } catch {
    evidence.push({
      fact: `npm registry response for ${url} could not be parsed as JSON`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  deps.cache.set(url, body, CACHE_TTL_MS);
  return doc;
}

/**
 * Repository URL: `repository.url` or the string form of `repository`.
 *
 * The value is registry-supplied and therefore untrusted. The npm
 * shorthands "github:owner/repo" and "owner/repo" are normalised to an
 * https GitHub URL; every result, normalised or not, is then passed
 * through `safeRegistryUrl`, which rejects non-http(s) protocols (this
 * includes `git+https:`, `git+ssh:` and `git:` forms), whitespace and
 * control characters (security requirement on registry-supplied URLs).
 */
function repositoryUrlFrom(
  repo: { url?: string } | string | undefined
): string | undefined {
  const raw = typeof repo === "string" ? repo : repo?.url;
  if (raw === undefined) return undefined;

  const gh = /^github:([^/\s]+)\/(.+?)(?:\.git)?$/i.exec(raw);
  if (gh) return safeRegistryUrl(`https://github.com/${gh[1]}/${gh[2]}`);
  if (/^[\w.-]+\/[\w.-]+$/.test(raw)) {
    return safeRegistryUrl(`https://github.com/${raw}`);
  }
  return safeRegistryUrl(raw);
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/**
 * Fetch and parse npm registry metadata for one package (Req 4.1–4.5).
 *
 * Request plan:
 * 1. Always `GET /<name>/latest` for the latest-version manifest.
 * 2. `GET /<name>` (full packument) lazily, only when the package resolved
 *    and either the latest version is not deprecated (the `time` map is
 *    needed for age-based scoring) or a pinned version was given (its
 *    deprecation status lives in the full packument).
 *
 * Returns the extracted `RegistryData` (or `null` with explanatory evidence
 * on failure) plus the evidence collected during the lookup.
 */
export async function fetchNpmDataDetailed(
  name: string,
  pinnedVersion: string | undefined,
  deps: CoreDeps
): Promise<NpmLookupResult> {
  const evidence: EvidenceItem[] = [];
  const latestUrl = `https://registry.npmjs.org/${name}/latest`;
  const fullUrl = `https://registry.npmjs.org/${name}`;

  const latestDoc = await fetchJsonDoc<NpmLatestDoc>(
    latestUrl,
    deps,
    evidence
  );
  if (!latestDoc || !latestDoc.version) {
    return { data: null, evidence };
  }

  const latestVersion = latestDoc.version;
  const deprecated = latestDoc.deprecated;

  // Lazy full-packument fetch: age scoring needs `time` unless the latest is
  // already a wreck by deprecation, and `deprecatedPinned` needs `versions`.
  const needFull = pinnedVersion !== undefined || deprecated === undefined;
  const fullDoc = needFull
    ? await fetchJsonDoc<NpmFullDoc>(fullUrl, deps, evidence)
    : null;
  if (needFull && !fullDoc) {
    return { data: null, evidence };
  }

  // Publish date of the latest version, from the full document's time map.
  const distLatest = fullDoc?.["dist-tags"]?.latest;
  const latestPublishedAt =
    fullDoc?.time?.[latestVersion] ??
    (distLatest !== undefined ? fullDoc?.time?.[distLatest] : undefined) ??
    "";

  const deprecatedPinned =
    pinnedVersion !== undefined
      ? fullDoc?.versions?.[pinnedVersion]?.deprecated
      : undefined;

  const repositoryUrl =
    repositoryUrlFrom(fullDoc?.repository) ??
    repositoryUrlFrom(latestDoc.repository);

  // Evidence for the observed release facts (Req 4.3).
  evidence.push({
    fact: `Latest npm release of ${name} is ${latestVersion}${
      latestPublishedAt ? `, published ${latestPublishedAt}` : ""
    }`,
    source_url: latestUrl,
    observed_at: nowIso(deps),
  });
  if (deprecated !== undefined) {
    evidence.push({
      fact: `npm registry marks ${name} latest (${latestVersion}) as deprecated: ${deprecated}`,
      source_url: latestUrl,
      observed_at: nowIso(deps),
    });
  }
  if (deprecatedPinned !== undefined) {
    evidence.push({
      fact: `npm registry marks pinned ${name} ${pinnedVersion} as deprecated: ${deprecatedPinned}`,
      source_url: fullUrl,
      observed_at: nowIso(deps),
    });
  }

  const data: RegistryData = {
    latestVersion,
    latestPublishedAt,
    deprecated,
    deprecatedPinned,
    repositoryUrl,
  };

  return { data, evidence };
}

/**
 * Convenience wrapper with the exact signature from the design: returns just
 * the `RegistryData`, or `null` when the package could not be resolved.
 * Callers that need the evidence trail (e.g. `audit()`) use
 * `fetchNpmDataDetailed` instead.
 */
export async function fetchNpmData(
  name: string,
  pinnedVersion: string | undefined,
  deps: CoreDeps
): Promise<RegistryData | null> {
  return (await fetchNpmDataDetailed(name, pinnedVersion, deps)).data;
}
