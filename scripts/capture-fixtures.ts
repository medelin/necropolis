// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Fixture capture script (Req 9.1–9.3, 9.5).
 *
 * Issues real, read-only network requests to PyPI, the npm registry, and
 * OSV.dev, and writes the raw responses to `fixtures/` using exactly the
 * path conventions of `packages/core/src/sources/fixture-fetch.ts`:
 *
 *   GET  https://pypi.org/pypi/<name>/json            → fixtures/pypi/<name>.json
 *   GET  https://pypi.org/pypi/<name>/<ver>/json      → fixtures/pypi/<name>-<ver>.json
 *   GET  https://registry.npmjs.org/<name>/latest      → fixtures/npm/<name>-latest.json
 *   GET  https://registry.npmjs.org/<name>            → fixtures/npm/<name>-full.json
 *   POST https://api.osv.dev/v1/querybatch            → fixtures/osv/<sha256>.json
 *   GET  https://api.osv.dev/v1/vulns/<id>            → fixtures/osv/<id>.json
 *
 * Every fixture file is the raw response body with a top-level `capturedAt`
 * ISO-8601 timestamp merged in, so age-based tests can use the capture
 * date as their reference clock (Req 9.5).  Extra top-level keys are ignored
 * by the registry clients, which read only the fields they need.
 *
 * The OSV batch bodies below mirror the pinned entries of the sample
 * manifests used by the fixture test suite (inline manifests in
 * `packages/core/src/audit.fixture.test.ts` and, once recorded, the sample
 * manifests of tasks 13.2/13.3).  The batch fixture filename is the SHA-256
 * of the canonicalised request body — the same canonicalisation as
 * `fixture-fetch.ts` and `osv.ts` — so a captured batch is served to any
 * audit run that issues the identical batch.
 *
 * Run with Node 26 (native type stripping):
 *   node scripts/capture-fixtures.ts
 */

import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(repoRoot, "fixtures");

/** Stamp merged into every fixture envelope. */
const capturedAt = new Date().toISOString();

// ---------------------------------------------------------------------------
// Capture plan
// ---------------------------------------------------------------------------

interface PypiTarget {
  name: string;
  /** Pinned version from the sample manifest (versioned fixture captured). */
  pinned?: string;
}

/**
 * PyPI packages: the 10 of the sample requirements manifest (plus the
 * yanked-release case `cryptography 37.0.3`), and extras chosen to span
 * healthy / adrift / wreck states.
 */
const PYPI_TARGETS: PypiTarget[] = [
  { name: "requests", pinned: "2.28.0" },
  { name: "flask" },
  { name: "nose", pinned: "1.3.7" },
  { name: "jinja2" },
  { name: "pycrypto", pinned: "2.6.1" },
  { name: "pyyaml", pinned: "6.0.1" },
  { name: "six" },
  { name: "urllib3" },
  { name: "distribute" },
  { name: "meld3" },
  { name: "cryptography", pinned: "37.0.3" },
  { name: "pytest" },
  { name: "certifi" },
  { name: "idna" },
  { name: "markupsafe" },
  { name: "werkzeug" },
  { name: "itsdangerous" },
  { name: "babel" },
];

/**
 * npm packages: the 10 of the sample package.json manifest plus extras
 * spanning healthy, adrift, and wreck (deprecated) states.
 */
const NPM_TARGETS: Array<{ name: string; pinned?: string }> = [
  { name: "express" },
  { name: "request", pinned: "2.88.0" },
  { name: "chalk" },
  { name: "lodash" },
  { name: "left-pad" },
  { name: "ms" },
  { name: "debug", pinned: "4.3.4" },
  { name: "tslint" },
  { name: "node-uuid" },
  { name: "colors" },
  { name: "uuid" },
  { name: "mkdirp" },
  { name: "moment" },
  { name: "minimist" },
  { name: "postcss" },
  { name: "core-js" },
];

/** OSV querybatch bodies (must mirror the sample manifests' pinned set). */
const OSV_BATCHES: Array<Array<{ name: string; ecosystem: string; version: string }>> = [
  // Single query — used by the OSV client fixture tests.
  [{ name: "requests", ecosystem: "PyPI", version: "2.28.0" }],
  // Sample requirements.txt pinned set (manifest order).
  [
    { name: "requests", ecosystem: "PyPI", version: "2.28.0" },
    { name: "nose", ecosystem: "PyPI", version: "1.3.7" },
    { name: "pycrypto", ecosystem: "PyPI", version: "2.6.1" },
    { name: "pyyaml", ecosystem: "PyPI", version: "6.0.1" },
    { name: "cryptography", ecosystem: "PyPI", version: "37.0.3" },
  ],
  // Sample package.json pinned set (manifest order).
  [
    { name: "request", ecosystem: "npm", version: "2.88.0" },
    { name: "debug", ecosystem: "npm", version: "4.3.4" },
  ],
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Same canonicalisation as fixture-fetch.ts / osv.ts (keys sorted). */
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

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Small concurrency pool (≤ 6 in flight, matching the engine's limit). */
async function pool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function run(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

interface Fetched {
  ok: boolean;
  status: number;
  body: unknown | null;
}

async function getJson(url: string): Promise<Fetched> {
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      return { ok: false, status: response.status, body: null };
    }
    return {
      ok: true,
      status: response.status,
      body: JSON.parse(await response.text()) as unknown,
    };
  } catch (err) {
    console.error(`  ! GET ${url} failed: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, status: 0, body: null };
  }
}

async function postJson(url: string, body: unknown): Promise<Fetched> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      return { ok: false, status: response.status, body: null };
    }
    return {
      ok: true,
      status: response.status,
      body: JSON.parse(await response.text()) as unknown,
    };
  } catch (err) {
    console.error(`  ! POST ${url} failed: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, status: 0, body: null };
  }
}

/** Write `body` with the `capturedAt` stamp to `fixtures/<rel>` (compact). */
async function writeFixture(rel: string, body: unknown): Promise<void> {
  const envelope =
    body !== null && typeof body === "object" && !Array.isArray(body)
      ? { ...(body as Record<string, unknown>), capturedAt }
      : { value: body, capturedAt };
  const path = join(fixturesDir, rel);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, JSON.stringify(envelope));
}

// Stale hand-made fixtures superseded by the real captures below.
const STALE_FIXTURES: string[] = [
  "pypi/driftwood.json",
  "pypi/driftwood-1.2.0.json",
  "osv/GHSA-test-0001-abcd.json",
  // Hand-made batch fixture for the pre-capture sample manifest (which
  // contained the fictional `driftwood 1.2.0` pin); superseded by the
  // real-captured batch hashes in OSV_BATCHES above.
  "osv/fe09e52cc8b9732c8c7170295aa59699f760f77bb8e01c21521dfcf63209b4d0.json",
];

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log(`Capture started at ${capturedAt}`);

  for (const rel of STALE_FIXTURES) {
    await rm(join(fixturesDir, rel), { force: true });
    console.log(`- removed stale fixture ${rel}`);
  }

  // ----- PyPI -------------------------------------------------------------
  const pypiJobs: Array<{ url: string; rel: string }> = [];
  for (const t of PYPI_TARGETS) {
    pypiJobs.push({
      url: `https://pypi.org/pypi/${t.name}/json`,
      rel: `pypi/${t.name}.json`,
    });
    if (t.pinned) {
      pypiJobs.push({
        url: `https://pypi.org/pypi/${t.name}/${t.pinned}/json`,
        rel: `pypi/${t.name}-${t.pinned}.json`,
      });
    }
  }
  console.log(`\nPyPI: ${pypiJobs.length} requests`);
  await pool(pypiJobs, 4, async (job) => {
    const res = await getJson(job.url);
    if (res.ok) {
      await writeFixture(job.rel, res.body);
      console.log(`  ✓ ${job.rel}`);
    } else {
      console.error(`  ✗ ${job.rel}: HTTP ${res.status} — skipped`);
    }
  });

  // ----- npm --------------------------------------------------------------
  const npmJobs: Array<{ url: string; rel: string }> = [];
  for (const t of NPM_TARGETS) {
    npmJobs.push({
      url: `https://registry.npmjs.org/${t.name}/latest`,
      rel: `npm/${t.name}-latest.json`,
    });
    npmJobs.push({
      url: `https://registry.npmjs.org/${t.name}`,
      rel: `npm/${t.name}-full.json`,
    });
  }
  console.log(`\nnpm: ${npmJobs.length} requests`);
  await pool(npmJobs, 4, async (job) => {
    const res = await getJson(job.url);
    if (res.ok) {
      await writeFixture(job.rel, res.body);
      console.log(`  ✓ ${job.rel}`);
    } else {
      console.error(`  ✗ ${job.rel}: HTTP ${res.status} — skipped`);
    }
  });

  // ----- OSV.dev ----------------------------------------------------------
  console.log(`\nOSV: ${OSV_BATCHES.length} querybatch requests`);
  const advisoryIds = new Set<string>();
  for (const queries of OSV_BATCHES) {
    const body = {
      queries: queries.map((q) => ({
        package: { name: q.name, ecosystem: q.ecosystem },
        version: q.version,
      })),
    };
    const canonical = canonicalizeJson(body);
    const hash = await sha256Hex(canonical);
    const res = await postJson("https://api.osv.dev/v1/querybatch", body);
    if (!res.ok) {
      console.error(`  ✗ batch ${hash}: HTTP ${res.status}`);
      continue;
    }
    await writeFixture(`osv/${hash}.json`, res.body);
    const results = (res.body as { results?: Array<{ vulns?: Array<{ id?: string }> }> }).results ?? [];
    console.log(`  ✓ osv/${hash.slice(0, 12)}… (${queries.length} queries)`);
    for (const r of results) {
      for (const v of r?.vulns ?? []) {
        if (typeof v?.id === "string" && v.id.length > 0) advisoryIds.add(v.id);
      }
    }
  }

  // ----- OSV advisory details ----------------------------------------------
  const detailIds = [...advisoryIds].sort();
  console.log(`\nOSV: ${detailIds.length} advisory-detail requests`);
  await pool(detailIds, 4, async (id) => {
    const res = await getJson(`https://api.osv.dev/v1/vulns/${id}`);
    if (res.ok) {
      await writeFixture(`osv/${id}.json`, res.body);
      console.log(`  ✓ osv/${id}.json`);
    } else {
      console.error(`  ✗ osv/${id}.json: HTTP ${res.status}`);
    }
  });

  console.log(`\nDone. capturedAt = ${capturedAt}`);
}

await main();
