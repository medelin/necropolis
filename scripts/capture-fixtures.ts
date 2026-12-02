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

import { mkdir, writeFile, rm, access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(repoRoot, "fixtures");

/**
 * By default the capture is INCREMENTAL: a fixture that already exists on
 * disk is left untouched (preserving its original `capturedAt`), and only
 * genuinely missing fixtures are fetched.  Pass `--force` to re-capture
 * everything with a fresh `capturedAt` stamp.
 */
const force = process.argv.includes("--force");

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
 *
 * The `pinned` versions below are the pins of the FULL sample
 * `requirements.txt` manifest that tasks 13.2/13.4 use (15 packages, all
 * pinned — the OSV batch fixtures were captured for exactly this set, in
 * manifest order):
 *
 *   requests==2.28.0      nose==1.3.7          pycrypto==2.6.1
 *   pyyaml==6.0.1         cryptography==37.0.3 flask==2.3.3
 *   jinja2==3.1.2         six==1.16.0          urllib3==1.26.18
 *   meld3==1.0.0          distribute==0.7.3    pytest==7.4.3
 *   certifi==2023.11.17   idna==3.6            markupsafe==2.1.3
 *
 * `babel`, `itsdangerous` and `werkzeug` are captured as additional
 * (unpinned) extras for state coverage.
 */
const PYPI_TARGETS: PypiTarget[] = [
  { name: "requests", pinned: "2.28.0" },
  { name: "flask", pinned: "2.3.3" },
  { name: "nose", pinned: "1.3.7" },
  { name: "jinja2", pinned: "3.1.2" },
  { name: "pycrypto", pinned: "2.6.1" },
  { name: "pyyaml", pinned: "6.0.1" },
  { name: "six", pinned: "1.16.0" },
  { name: "urllib3", pinned: "1.26.18" },
  { name: "distribute", pinned: "0.7.3" },
  { name: "meld3", pinned: "1.0.0" },
  { name: "cryptography", pinned: "37.0.3" },
  { name: "pytest", pinned: "7.4.3" },
  { name: "certifi", pinned: "2023.11.17" },
  { name: "idna", pinned: "3.6" },
  { name: "markupsafe", pinned: "2.1.3" },
  { name: "itsdangerous" },
  { name: "babel" },
  { name: "werkzeug" },
];

/**
 * npm packages: the 15 of the sample package.json manifest (all exact
 * pins, matching the npm OSV batch below) plus `postcss` as an extra
 * captured for state coverage.  npm pinned data comes from the full
 * packument (`<name>-full.json`), so `pinned` here only documents the
 * sample manifest's pins.
 */
const NPM_TARGETS: Array<{ name: string; pinned?: string }> = [
  { name: "express", pinned: "4.21.2" },
  { name: "request", pinned: "2.88.0" },
  { name: "chalk", pinned: "5.3.0" },
  { name: "lodash", pinned: "4.17.21" },
  { name: "left-pad", pinned: "1.3.0" },
  { name: "ms", pinned: "2.1.3" },
  { name: "debug", pinned: "4.3.4" },
  { name: "tslint", pinned: "6.1.3" },
  { name: "node-uuid", pinned: "1.4.8" },
  { name: "colors", pinned: "1.4.0" },
  { name: "uuid", pinned: "8.3.2" },
  { name: "mkdirp", pinned: "0.5.6" },
  { name: "moment", pinned: "2.29.4" },
  { name: "minimist", pinned: "1.2.8" },
  { name: "core-js", pinned: "3.35.0" },
  { name: "postcss" },
  // Alive package used by the install-gate tests (mcp-gate task 3.2).
  { name: "undici" },
];

/**
 * OSV querybatch bodies (must mirror the sample manifests' pinned set).
 * Batches 0–2 mirror the inline test manifests of
 * `audit.fixture.test.ts`; batches 3–4 mirror the FULL sample manifests
 * of tasks 13.2/13.3 (15 packages each, all pinned, in manifest order).
 */
const OSV_BATCHES: Array<Array<{ name: string; ecosystem: string; version: string }>> = [
  // Single query — used by the OSV client fixture tests.
  [{ name: "requests", ecosystem: "PyPI", version: "2.28.0" }],
  // Inline requirements.txt pinned set (manifest order).
  [
    { name: "requests", ecosystem: "PyPI", version: "2.28.0" },
    { name: "nose", ecosystem: "PyPI", version: "1.3.7" },
    { name: "pycrypto", ecosystem: "PyPI", version: "2.6.1" },
    { name: "pyyaml", ecosystem: "PyPI", version: "6.0.1" },
    { name: "cryptography", ecosystem: "PyPI", version: "37.0.3" },
  ],
  // Inline package.json exact-pin set (manifest order).
  [
    { name: "request", ecosystem: "npm", version: "2.88.0" },
    { name: "debug", ecosystem: "npm", version: "4.3.4" },
  ],
  // FULL sample requirements.txt (tasks 13.2/13.4) — 15 pinned packages.
  [
    { name: "requests", ecosystem: "PyPI", version: "2.28.0" },
    { name: "nose", ecosystem: "PyPI", version: "1.3.7" },
    { name: "pycrypto", ecosystem: "PyPI", version: "2.6.1" },
    { name: "pyyaml", ecosystem: "PyPI", version: "6.0.1" },
    { name: "cryptography", ecosystem: "PyPI", version: "37.0.3" },
    { name: "flask", ecosystem: "PyPI", version: "2.3.3" },
    { name: "jinja2", ecosystem: "PyPI", version: "3.1.2" },
    { name: "six", ecosystem: "PyPI", version: "1.16.0" },
    { name: "urllib3", ecosystem: "PyPI", version: "1.26.18" },
    { name: "meld3", ecosystem: "PyPI", version: "1.0.0" },
    { name: "distribute", ecosystem: "PyPI", version: "0.7.3" },
    { name: "pytest", ecosystem: "PyPI", version: "7.4.3" },
    { name: "certifi", ecosystem: "PyPI", version: "2023.11.17" },
    { name: "idna", ecosystem: "PyPI", version: "3.6" },
    { name: "markupsafe", ecosystem: "PyPI", version: "2.1.3" },
  ],
  // FULL sample package.json (tasks 13.3/13.4) — 15 exact pins.
  [
    { name: "express", ecosystem: "npm", version: "4.21.2" },
    { name: "request", ecosystem: "npm", version: "2.88.0" },
    { name: "chalk", ecosystem: "npm", version: "5.3.0" },
    { name: "lodash", ecosystem: "npm", version: "4.17.21" },
    { name: "left-pad", ecosystem: "npm", version: "1.3.0" },
    { name: "ms", ecosystem: "npm", version: "2.1.3" },
    { name: "debug", ecosystem: "npm", version: "4.3.4" },
    { name: "tslint", ecosystem: "npm", version: "6.1.3" },
    { name: "node-uuid", ecosystem: "npm", version: "1.4.8" },
    { name: "colors", ecosystem: "npm", version: "1.4.0" },
    { name: "uuid", ecosystem: "npm", version: "8.3.2" },
    { name: "mkdirp", ecosystem: "npm", version: "0.5.6" },
    { name: "moment", ecosystem: "npm", version: "2.29.4" },
    { name: "minimist", ecosystem: "npm", version: "1.2.8" },
    { name: "core-js", ecosystem: "npm", version: "3.35.0" },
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

/** True when the fixture file already exists on disk. */
async function fixtureExists(rel: string): Promise<boolean> {
  try {
    await access(join(fixturesDir, rel));
    return true;
  } catch {
    return false;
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
    if (!force && (await fixtureExists(job.rel))) {
      console.log(`  = ${job.rel} (exists, kept)`);
      return;
    }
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
    if (!force && (await fixtureExists(job.rel))) {
      console.log(`  = ${job.rel} (exists, kept)`);
      return;
    }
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
    const rel = `osv/${hash}.json`;
    let results: Array<{ vulns?: Array<{ id?: string }> }> = [];
    if (!force && (await fixtureExists(rel))) {
      // Reuse the recorded batch; still collect its advisory IDs so that
      // any missing detail fixtures can be fetched below.
      const existing = JSON.parse(
        await readFile(join(fixturesDir, rel), "utf8")
      ) as { results?: Array<{ vulns?: Array<{ id?: string }> }> };
      results = existing.results ?? [];
      console.log(`  = osv/${hash.slice(0, 12)}… (exists, kept)`);
    } else {
      const res = await postJson("https://api.osv.dev/v1/querybatch", body);
      if (!res.ok) {
        console.error(`  ✗ batch ${hash}: HTTP ${res.status}`);
        continue;
      }
      await writeFixture(rel, res.body);
      results =
        (res.body as { results?: Array<{ vulns?: Array<{ id?: string }> }> })
          .results ?? [];
      console.log(`  ✓ osv/${hash.slice(0, 12)}… (${queries.length} queries)`);
    }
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
    const rel = `osv/${id}.json`;
    if (!force && (await fixtureExists(rel))) {
      console.log(`  = ${rel} (exists, kept)`);
      return;
    }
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
