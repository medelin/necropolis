// SPDX-License-Identifier: AGPL-3.0-only

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { audit } from "./audit.js";
import type { ManifestKind } from "./audit.js";
import { makeFixtureFetch } from "./sources/fixture-fetch.js";
import type { Cache, Clock, CoreDeps } from "./sources/types.js";

// ---------------------------------------------------------------------------
// Test-only helpers (node:fs loader, fixed clock, in-memory cache)
//
// Fixture-mode wiring: `deps.fetch` is the fixture adapter built on a
// node:fs loader (same pattern as the pypi/npm client fixture tests), and
// `deps.fixtureMode` is deliberately NOT set. Setting it would make audit()
// call the zero-argument `makeFixtureFetch()` whose default loader uses a
// dynamic `import()` of a file:// JSON URL, which is unreliable under the
// vitest module runner; the injected loader avoids that entirely. With
// fixtureMode unset, audit() wraps `deps.fetch` in the per-request timeout
// and the 6-slot concurrency limiter and then calls it — every request is
// answered from `fixtures/`, nothing ever reaches the network, and any URL
// without a fixture file throws `FixtureNotFoundError`.
// ---------------------------------------------------------------------------

/** Repo root resolved from this file's location (packages/core/src → 3 levels up) */
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

function makeNodeLoader() {
  return async (fixturePath: string): Promise<unknown> => {
    const absPath = join(repoRoot, fixturePath);
    const text = await readFile(absPath, "utf-8");
    return JSON.parse(text) as unknown;
  };
}

/** Capture date shared by every fixture (used as the deterministic clock). */
const CAPTURED_AT = Date.parse("2026-12-01T13:46:52.117Z");

const clock: Clock = { now: () => CAPTURED_AT };

function makeMemoryCache(): Cache {
  const store = new Map<string, string>();
  return {
    get: (url) => store.get(url),
    set: (url, body) => {
      store.set(url, body);
    },
  };
}

/** CoreDeps wired to the fixture adapter — the test never touches the network. */
function makeAuditDeps(): CoreDeps {
  return {
    fetch: makeFixtureFetch(makeNodeLoader()),
    clock,
    cache: makeMemoryCache(),
  };
}

// ---------------------------------------------------------------------------
// Sample manifests (inline; recorded-fixture manifests are tasks 13.2/13.3)
//
// Only packages whose registry fixtures exist under fixtures/ are used.
// Pinned (PyPI `==` / npm exact) entries additionally have versioned or full
// packument fixtures; they also form the OSV querybatch, whose batch fixture
// files (sha256 of the canonicalised request body) were added for these
// exact manifests.
// ---------------------------------------------------------------------------

/** 10 PyPI packages: 5 pinned, 5 unpinned. */
const REQUIREMENTS_TXT = [
  "requests==2.28.0",
  "flask",
  "nose==1.3.7",
  "jinja2",
  "pycrypto==2.6.1",
  "pyyaml==6.0.1",
  "six",
  "urllib3",
  "meld3",
  "cryptography==37.0.3",
  "",
].join("\n");

/** 10 npm packages: 2 exact pins, 8 caret ranges. */
const PACKAGE_JSON = JSON.stringify(
  {
    name: "sample-ghost-fleet",
    version: "0.0.0",
    dependencies: {
      express: "^4.21.2",
      request: "2.88.0",
      chalk: "^5.3.0",
      lodash: "^4.17.21",
      "left-pad": "^1.3.0",
      ms: "^2.1.3",
      debug: "4.3.4",
      tslint: "^6.1.3",
      "node-uuid": "^1.4.8",
      colors: "^1.4.0",
    },
  },
  null,
  2
);

// ---------------------------------------------------------------------------
// Structural invariants shared by both manifests
// ---------------------------------------------------------------------------

interface Tally {
  alive: number;
  adrift: number;
  wreck: number;
  unknown: number;
  contaminated: number;
}

function tallyPackages(
  packages: Array<{ state: string; contaminated: boolean }>
): Tally {
  const t: Tally = {
    alive: 0,
    adrift: 0,
    wreck: 0,
    unknown: 0,
    contaminated: 0,
  };
  for (const p of packages) {
    if (p.state === "alive") t.alive += 1;
    else if (p.state === "adrift") t.adrift += 1;
    else if (p.state === "wreck") t.wreck += 1;
    else t.unknown += 1;
    if (p.contaminated) t.contaminated += 1;
  }
  return t;
}

/**
 * Assert the structural invariants that hold for every conforming result:
 * the summary equals the tally taken over `packages`, one scored package
 * per parsed manifest entry, and (for these all-fixture manifests) no
 * package in the `unknown` state — the registry fixtures all exist, so a
 * `no signal` result here would mean a fixture was not actually served.
 */
function assertInvariants(
  result: Awaited<ReturnType<typeof audit>>,
  expectedPackages: number
): void {
  expect(result.packages).toHaveLength(expectedPackages);
  const tally = tallyPackages(result.packages);
  expect(result.summary).toEqual(tally);
  expect(
    tally.alive + tally.adrift + tally.wreck + tally.unknown
  ).toBe(result.packages.length);
  expect(result.summary.contaminated).toBe(tally.contaminated);
  expect(result.summary.unknown).toBe(0);
  // Every package carries a non-empty evidence trail (Req 8.3/8.4).
  for (const p of result.packages) {
    expect(p.evidence.length).toBeGreaterThan(0);
    for (const e of p.evidence) {
      expect(e.observed_at).toBe("2026-12-01T13:46:52.117Z");
      // Same check the schema's `uri` format applies (validate.ts).
      expect(e.source_url).toMatch(/^[a-z][a-z0-9+.-]*:\/\//i);
    }
    expect(typeof p.epitaph).toBe("string");
  }
}

// ---------------------------------------------------------------------------
// Schema conformance (Req 8.5)
//
// `audit()` runs `validateAuditResult()` on every result before it resolves,
// so a successful return IS the schema-conformance check: a non-conforming
// result would throw a descriptive schema-validation Error. These tests
// additionally assert the structural invariants above.
//
// NOTE: the full-round known-state assertions (nose → wreck, driftwood →
// yanked wreck, six → presumed, request → deprecated wreck, …) belong to
// task 13.4 and are intentionally omitted here.
// ---------------------------------------------------------------------------

describe("audit() — schema conformance (Req 8.5)", () => {
  it("requirements.txt manifest: resolves (schema-valid) and invariants hold", async () => {
    const result = await audit(REQUIREMENTS_TXT, "requirements.txt", makeAuditDeps());
    assertInvariants(result, 10);
  });

  it("package.json manifest: resolves (schema-valid) and invariants hold", async () => {
    const result = await audit(PACKAGE_JSON, "package.json", makeAuditDeps());
    assertInvariants(result, 10);
  });

  it("every package of both manifests appears exactly once, names normalised", async () => {
    const py = await audit(REQUIREMENTS_TXT, "requirements.txt", makeAuditDeps());
    expect(new Set(py.packages.map((p) => p.entry.name)).size).toBe(10);
    expect(py.packages.every((p) => p.entry.ecosystem === "pypi")).toBe(true);

    const js = await audit(PACKAGE_JSON, "package.json", makeAuditDeps());
    expect(new Set(js.packages.map((p) => p.entry.name)).size).toBe(10);
    expect(js.packages.every((p) => p.entry.ecosystem === "npm")).toBe(true);
    // npm names are lowercased by the parser; request's exact pin survives.
    const request = js.packages.find((p) => p.entry.name === "request");
    expect(request?.entry.pinnedVersion).toBe("2.88.0");
  });

  it("empty requirements.txt: all-zero summary, empty arrays (Req 8.6)", async () => {
    const result = await audit("", "requirements.txt", makeAuditDeps());
    expect(result.summary).toEqual({
      alive: 0,
      adrift: 0,
      wreck: 0,
      unknown: 0,
      contaminated: 0,
    });
    expect(result.packages).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("comment-only requirements.txt: all-zero summary, empty arrays (Req 8.6)", async () => {
    const result = await audit(
      "# nothing but comments\n\n   \n",
      "requirements.txt",
      makeAuditDeps()
    );
    expect(result.packages).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.summary.alive + result.summary.unknown).toBe(0);
  });

  it("empty dependencies in package.json: all-zero summary, empty arrays (Req 8.6)", async () => {
    const result = await audit(
      JSON.stringify({ name: "empty", version: "0.0.0" }),
      "package.json",
      makeAuditDeps()
    );
    expect(result.packages).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("unknown manifest kind is rejected", async () => {
    await expect(
      audit("", "Cargo.toml" as ManifestKind, makeAuditDeps())
    ).rejects.toThrow(/Unknown manifest kind/);
  });
});

// ---------------------------------------------------------------------------
// Task 13.4 extension point — full-round known-state assertions
//
// The describe block below is deliberately left as a placeholder. Task 13.4
// will extend this file (or its recorded-fixture manifests) with assertions
// such as:
//   - nose 1.3.7 → wreck, presumed (silent since 2015)
//   - cryptography 37.0.3 → wreck, yanked (explicit PyPI signal)
//   - meld3 → wreck, inactive (classifier 7)
//   - pycrypto 2.6.1 → wreck + contaminated (registry + OSV advisories)
//   - request 2.88.0 → wreck, deprecated (npm signal) + contaminated
//   - six → released 2024-12, alive near the threshold (never "dead"
//     without an explicit registry signal)
// ---------------------------------------------------------------------------

describe("audit() — full-round known-state assertions (task 13.4, not implemented here)", () => {
  it.todo("known-state assertions for the requirements.txt sample manifest");
  it.todo("known-state assertions for the package.json sample manifest");
});
