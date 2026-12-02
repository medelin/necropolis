// SPDX-License-Identifier: AGPL-3.0-only

import type { CoreDeps, RegistryData } from "./types.js";
import { CACHE_TTL_MS } from "./types.js";
import type { EvidenceItem } from "../scoring/scorer.js";
import { safeRegistryUrl } from "./safe-url.js";

/** The PyPI trove classifier that marks a package as explicitly inactive. */
const INACTIVE_CLASSIFIER = "Development Status :: 7 - Inactive";

/**
 * Full result of a PyPI lookup: the extracted `RegistryData` (or `null` when
 * the package could not be resolved) plus every `EvidenceItem` collected on
 * the way — 404s, network failures, and observed release facts.
 */
export interface PypiLookupResult {
  data: RegistryData | null;
  evidence: EvidenceItem[];
}

// ---------------------------------------------------------------------------
// Loose shapes of the PyPI JSON API responses (only the fields we read).
// ---------------------------------------------------------------------------

interface PyFile {
  upload_time_iso_8601?: string;
  upload_time?: string;
  yanked?: boolean;
  yanked_reason?: string | null;
}

interface PyInfo {
  name?: string;
  version?: string;
  yanked?: boolean;
  yanked_reason?: string | null;
  classifiers?: string[];
  home_page?: string | null;
  project_urls?: Record<string, string> | null;
}

interface PyDoc {
  info?: PyInfo;
  /** Only present on the unversioned (`/pypi/<name>/json`) document. */
  releases?: Record<string, PyFile[]>;
  /** Files of the release this document describes. */
  urls?: PyFile[];
  /** Only present on the versioned document, when PyPI knows of advisories. */
  vulnerabilities?: Array<{ id?: string }>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function nowIso(deps: CoreDeps): string {
  return new Date(deps.clock.now()).toISOString();
}

/**
 * Fetch a PyPI JSON document via the injected fetch + cache, or `null` when
 * the request fails for any reason (404, other HTTP error, network error,
 * invalid JSON).  Every failure appends an evidence item; the error never
 * propagates (Req 3.4, 3.5, 7.1).
 */
async function fetchJsonDoc(
  url: string,
  deps: CoreDeps,
  evidence: EvidenceItem[]
): Promise<PyDoc | null> {
  const cached = deps.cache.get(url);
  if (cached !== undefined) {
    try {
      return JSON.parse(cached) as PyDoc;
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
      fact: `PyPI request for ${url} failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  if (response.status === 404) {
    evidence.push({
      fact: `PyPI returned 404 Not Found for ${url}`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  if (!response.ok) {
    evidence.push({
      fact: `PyPI returned HTTP ${response.status} for ${url}`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  let body: string;
  let doc: PyDoc;
  try {
    body = await response.text();
    doc = JSON.parse(body) as PyDoc;
  } catch {
    evidence.push({
      fact: `PyPI response for ${url} could not be parsed as JSON`,
      source_url: url,
      observed_at: nowIso(deps),
    });
    return null;
  }

  deps.cache.set(url, body, CACHE_TTL_MS);
  return doc;
}

/** Earliest file upload time among a release's files, or null when unknown. */
function earliestUploadTime(files: PyFile[]): string | null {
  let earliest: string | null = null;
  for (const file of files) {
    const t = file.upload_time_iso_8601 ?? file.upload_time ?? null;
    if (t !== null && (earliest === null || t < earliest)) {
      earliest = t;
    }
  }
  return earliest;
}

/**
 * Repository URL preference order: Repository, Source Code, Source,
 * home_page.  Every candidate is registry-supplied and therefore
 * untrusted: each is passed through `safeRegistryUrl`, which rejects
 * non-http(s) protocols, whitespace, and control characters, so only a
 * canonical absolute http(s) URL can be returned (security requirement
 * on registry-supplied URLs).
 */
function repositoryUrlFrom(info: PyInfo): string | undefined {
  const urls = info.project_urls ?? undefined;
  const candidates = [
    urls?.["Repository"],
    urls?.["Source Code"],
    urls?.["Source"],
    info.home_page ?? undefined,
  ];
  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    const safe = safeRegistryUrl(candidate);
    if (safe !== undefined) return safe;
  }
  return undefined;
}

/** True when the pinned release is yanked, at either the info or file level. */
function pinnedIsYanked(doc: PyDoc | null): boolean | undefined {
  if (!doc) return undefined;
  if (doc.info?.yanked === true) return true;
  return (doc.urls ?? []).some((f) => f.yanked === true);
}

function yankReasonFrom(doc: PyDoc | null): string | undefined {
  const infoReason = doc?.info?.yanked_reason;
  if (infoReason) return infoReason;
  const fileReason = (doc?.urls ?? []).find(
    (f) => f.yanked === true && f.yanked_reason
  )?.yanked_reason;
  return fileReason ?? undefined;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/**
 * Fetch and parse PyPI metadata for one Python package (Req 3.1–3.5).
 *
 * Pinned packages trigger both the versioned and the unversioned endpoint;
 * unpinned packages only the unversioned one.  Returns the extracted
 * `RegistryData` (or `null` with explanatory evidence on failure) plus the
 * evidence collected during the lookup.
 */
export async function fetchPypiDataDetailed(
  name: string,
  pinnedVersion: string | undefined,
  deps: CoreDeps
): Promise<PypiLookupResult> {
  const evidence: EvidenceItem[] = [];
  const latestUrl = `https://pypi.org/pypi/${name}/json`;
  const pinnedUrl = pinnedVersion
    ? `https://pypi.org/pypi/${name}/${pinnedVersion}/json`
    : null;

  const [latestDoc, pinnedDoc] = await Promise.all([
    fetchJsonDoc(latestUrl, deps, evidence),
    pinnedUrl ? fetchJsonDoc(pinnedUrl, deps, evidence) : null,
  ]);

  const info = latestDoc?.info;
  if (!latestDoc || !info || !info.version) {
    return { data: null, evidence };
  }

  const latestVersion = info.version;
  const latestFiles =
    latestDoc.releases?.[latestVersion] ?? latestDoc.urls ?? [];
  const latestPublishedAt =
    earliestUploadTime(latestFiles) ??
    earliestUploadTime(latestDoc.urls ?? []) ??
    "";

  // Classifiers of the pinned release (what the user actually installs),
  // falling back to the classifiers of the latest release.
  const classifiers =
    pinnedDoc?.info?.classifiers?.length
      ? pinnedDoc.info.classifiers
      : (info.classifiers ?? []);
  const isInactive = classifiers.includes(INACTIVE_CLASSIFIER);

  const pinnedYanked = pinnedIsYanked(pinnedDoc);
  const yankReason = pinnedYanked ? yankReasonFrom(pinnedDoc) : undefined;

  const vulnIds = (pinnedDoc?.vulnerabilities ?? [])
    .map((v) => v.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);

  const repositoryUrl = repositoryUrlFrom(info);

  // Evidence for the observed release facts (Req 3.3).
  evidence.push({
    fact: `Latest PyPI release of ${name} is ${latestVersion}${
      latestPublishedAt ? `, uploaded ${latestPublishedAt}` : ""
    }`,
    source_url: latestUrl,
    observed_at: nowIso(deps),
  });
  if (pinnedVersion && pinnedDoc?.info) {
    evidence.push({
      fact: `Pinned release ${name} ${pinnedVersion} present on PyPI`,
      source_url: pinnedUrl as string,
      observed_at: nowIso(deps),
    });
  }
  if (pinnedYanked) {
    evidence.push({
      fact: `Pinned release ${name} ${pinnedVersion} is yanked${
        yankReason ? `: ${yankReason}` : ""
      }`,
      source_url: pinnedUrl as string,
      observed_at: nowIso(deps),
    });
  }
  if (isInactive) {
    evidence.push({
      fact: `PyPI classifier "${INACTIVE_CLASSIFIER}" present for ${name}`,
      source_url: pinnedUrl ?? latestUrl,
      observed_at: nowIso(deps),
    });
  }
  for (const id of vulnIds) {
    evidence.push({
      fact: `Advisory ${id} reported for ${name} ${pinnedVersion}`,
      source_url: pinnedUrl as string,
      observed_at: nowIso(deps),
    });
  }

  const data: RegistryData = {
    latestVersion,
    latestPublishedAt,
    pinnedYanked,
    yankReason,
    isInactive,
    repositoryUrl,
    vulnerabilities: vulnIds.length > 0 ? vulnIds : undefined,
  };

  return { data, evidence };
}

/**
 * Convenience wrapper with the exact signature from the design: returns just
 * the `RegistryData`, or `null` when the package could not be resolved.
 * Callers that need the evidence trail (e.g. `audit()`) use
 * `fetchPypiDataDetailed` instead.
 */
export async function fetchPypiData(
  name: string,
  pinnedVersion: string | undefined,
  deps: CoreDeps
): Promise<RegistryData | null> {
  return (await fetchPypiDataDetailed(name, pinnedVersion, deps)).data;
}
