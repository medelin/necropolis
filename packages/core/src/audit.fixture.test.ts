// SPDX-License-Identifier: AGPL-3.0-only

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { audit } from "./audit.js";
import type { ManifestKind } from "./audit.js";
import { makeFixtureFetch } from "./sources/fixture-fetch.js";
import { FixtureNotFoundError } from "./sources/fixture-fetch.js";
import type { Cache, Clock, CoreDeps } from "./sources/types.js";
import type { State } from "./scoring/scorer.js";

// ---------------------------------------------------------------------------
// Fixture-mode wiring (Req 9.4, 9.5)
//
// `deps.fetch` is the fixture adapter built on a node:fs loader; the
// injected adapter is used (not `deps.fixtureMode`, whose default loader
// relies on a dynamic file:// import that is unreliable under the vitest
// module runner). Every request is answered from `fixtures/`; any URL
// without a fixture file throws `FixtureNotFoundError` naming the URL, so
// a test can never silently fall through to the network.
// ---------------------------------------------------------------------------

/** Repo root resolved from this file's location (packages/core/src → 3 levels up). */
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

function makeNodeLoader() {
  return async (fixturePath: string): Promise<unknown> => {
    const absPath = join(repoRoot, fixturePath);
    const text = await readFile(absPath, "utf-8");
    return JSON.parse(text) as unknown;
  };
}

/**
 * Reference clock = the `capturedAt` stamp of the newer fixture batch
 * (2026-12-02T10:59:00.560Z, 54 files: the versioned PyPI documents and the
 * OSV batch fixtures keyed for the sample manifests). The older batch is
 * stamped one day earlier (2026-12-01T13:46:52.117Z); per the 13.1 capture
 * verification no sample package sits within a day of a 24/48-month
 * boundary, so the later stamp is the consistent choice for both batches.
 */
const CAPTURED_AT = "2026-12-02T10:59:00.560Z";
const clock: Clock = { now: () => Date.parse(CAPTURED_AT) };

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

/** Read a recorded sample manifest from the repo's fixtures/ directory. */
async function readFixture(name: string): Promise<string> {
  return readFile(join(repoRoot, "fixtures", name), "utf-8");
}

// ---------------------------------------------------------------------------
// Expected states, derived from the fixture data (not from memory)
//
// Every expectation below was computed from the recorded registry documents
// and the OSV batch responses relative to CAPTURED_AT:
//   - PyPI: latest version + earliest upload time of the latest release from
//     `fixtures/pypi/<name>.json` (its `urls` files); pinned-release signals
//     (yanked, classifier "Development Status :: 7 - Inactive", advisory
//     ids from the `vulnerabilities` array) from
//     `fixtures/pypi/<name>-<version>.json`.
//   - npm: latest version + `deprecated` from `fixtures/npm/<name>-latest.json`;
//     publish time of the latest version and the pinned version's deprecation
//     from `fixtures/npm/<name>-full.json`.
//   - OSV: advisory ids per package, in manifest order, from the querybatch
//     fixtures `fixtures/osv/c2ec78fd…json` (PyPI sample) and
//     `fixtures/osv/141cda5b…json` (npm sample).
// Age thresholds: ≤ 24 months alive, ≤ 48 adrift, > 48 presumed wreck.
// ---------------------------------------------------------------------------

interface Expected {
  state: State;
  contaminated?: boolean;
  ringCount?: 0 | 1 | 2 | 3;
  wreckReason?: "deprecated" | "yanked" | "inactive" | "presumed";
  successor?: string;
  lastPublishedAt?: string;
}

/** requirements.txt sample (fixtures/sample-requirements.txt), all pinned. */
const PYPI_EXPECTED: Record<string, Expected> = {
  // requests 2.28.0 — latest 2.34.2 (2026-05-14, 6 months); 8 merged
  // advisories (OSV batch + pinned-doc vulnerabilities) → ring 3.
  requests: { state: "alive", contaminated: true, ringCount: 3 },
  // nose 1.3.7 — no release since 2015-06-02 (138 months), no explicit
  // signal → presumed wreck; successor pytest; no advisories.
  nose: {
    state: "wreck",
    wreckReason: "presumed",
    successor: "pytest",
    lastPublishedAt: "2015-06-02T09:12:32.961855Z",
  },
  // pycrypto 2.6.1 — silent since 2014-06-20 (149 months), presumed wreck;
  // 4 advisories (PYSEC-2017-94, PYSEC-2018-97, GHSA-6528…, GHSA-cq27…) →
  // ring 2; successor pycryptodome.
  pycrypto: {
    state: "wreck",
    wreckReason: "presumed",
    contaminated: true,
    ringCount: 2,
    successor: "pycryptodome",
  },
  // pyyaml 6.0.1 — latest 6.0.4 released 2026-11-20 → alive, clean.
  pyyaml: { state: "alive", lastPublishedAt: "2026-11-20T23:34:39.807190Z" },
  // cryptography 37.0.3 — the pinned release is yanked (explicit signal) →
  // wreck; 22 merged advisories → ring 3.
  cryptography: {
    state: "wreck",
    wreckReason: "yanked",
    contaminated: true,
    ringCount: 3,
  },
  // flask 2.3.3 — latest 3.1.3 (2026-02-19, 9 months) → alive; 2 advisories
  // → ring 1.
  flask: { state: "alive", contaminated: true, ringCount: 1 },
  // jinja2 3.1.2 — latest 3.1.6 (2025-03-05, 20 months) → alive; 10
  // advisories → ring 3.
  jinja2: { state: "alive", contaminated: true, ringCount: 3 },
  // six 1.16.0 — latest 1.17.0 (2024-12-04, 23 months) → alive, clean.
  six: { state: "alive", lastPublishedAt: "2024-12-04T17:35:26.475808Z" },
  // urllib3 1.26.18 — latest 2.8.0 (2026-09-15, 2 months) → alive; 16
  // advisories → ring 3.
  urllib3: { state: "alive", contaminated: true, ringCount: 3 },
  // meld3 1.0.0 — no release since 2020-04-08 (79 months), no explicit
  // signal → presumed wreck, clean.
  meld3: { state: "wreck", wreckReason: "presumed" },
  // distribute 0.7.3 — silent since 2013-07-05 (160 months) → presumed
  // wreck; successor setuptools.
  distribute: { state: "wreck", wreckReason: "presumed", successor: "setuptools" },
  // pytest 7.4.3 — latest 9.2.0 (2026-10-27) → alive; 2 advisories → ring 1.
  pytest: { state: "alive", contaminated: true, ringCount: 1 },
  // certifi 2023.11.17 — latest 2026.11.20 (2026-11-20) → alive; 4
  // advisories → ring 2.
  certifi: { state: "alive", contaminated: true, ringCount: 2 },
  // idna 3.6 — latest 3.20 (2026-09-17) → alive; 4 advisories → ring 2.
  idna: { state: "alive", contaminated: true, ringCount: 2 },
  // markupsafe 2.1.3 — latest 3.0.4 (2026-10-02) → alive, clean.
  markupsafe: { state: "alive" },
};

/** package.json sample (fixtures/sample-package.json), all exact pins. */
const NPM_EXPECTED: Record<string, Expected> = {
  // express 4.21.2 — latest 5.3.0 published 2026-10-09 → alive, clean.
  express: { state: "alive" },
  // request 2.88.0 — latest (and pinned) deprecated: "request has been
  // deprecated …" → wreck (deprecated); 1 OSV advisory (GHSA-p8p7…) →
  // ring 1; successor got.
  request: {
    state: "wreck",
    wreckReason: "deprecated",
    contaminated: true,
    ringCount: 1,
    successor: "got",
  },
  // chalk 5.3.0 — latest 6.0.1 (2026-09-27) → alive, clean.
  chalk: { state: "alive" },
  // lodash 4.17.21 — latest 4.18.1 (2026-04-01) → alive; 2 advisories
  // (GHSA-r5fr…, GHSA-xxjr…) → ring 1.
  lodash: { state: "alive", contaminated: true, ringCount: 1 },
  // left-pad 1.3.0 — deprecated: "use String.prototype.padStart()" →
  // wreck, clean.
  "left-pad": { state: "wreck", wreckReason: "deprecated" },
  // ms 2.1.3 — latest 2.1.3 published 2020-12-08 (71 months) → presumed
  // wreck, clean.
  ms: { state: "wreck", wreckReason: "presumed" },
  // debug 4.3.4 — latest 4.4.3 (2025-09-13, 14 months) → alive, clean.
  debug: { state: "alive" },
  // tslint 6.1.3 — deprecated ("TSLint has been deprecated in favor of
  // ESLint…") → wreck; successor eslint.
  tslint: { state: "wreck", wreckReason: "deprecated", successor: "eslint" },
  // node-uuid 1.4.8 — deprecated ("Use uuid module instead") → wreck, clean.
  "node-uuid": { state: "wreck", wreckReason: "deprecated" },
  // colors 1.4.0 — latest 1.4.0 published 2019-09-22 (86 months) → presumed
  // wreck, clean.
  colors: { state: "wreck", wreckReason: "presumed" },
  // uuid 8.3.2 — the pinned 8.3.2 is deprecated ("uuid@10 and below is no
  // longer supported…") while latest 14.0.3 is not → wreck (deprecated
  // pinned); 1 advisory (GHSA-w5hq…) → ring 1.
  uuid: {
    state: "wreck",
    wreckReason: "deprecated",
    contaminated: true,
    ringCount: 1,
  },
  // mkdirp 0.5.6 — latest 3.0.1 published 2023-04-24 (43 months) → adrift,
  // clean.
  mkdirp: { state: "adrift" },
  // moment 2.29.4 — latest 2.31.0 (2026-09-15) → alive; 1 advisory
  // (GHSA-4p3w…) → ring 1.
  moment: { state: "alive", contaminated: true, ringCount: 1 },
  // minimist 1.2.8 — latest 1.2.8 published 2023-02-09 (45 months) →
  // adrift, clean.
  minimist: { state: "adrift" },
  // core-js 3.35.0 — latest 3.51.0 (2026-10-19) → alive, clean.
  "core-js": { state: "alive" },
};

/** Summary tallies implied by the tables above. */
function tally(table: Record<string, Expected>) {
  const t = {
    alive: 0,
    adrift: 0,
    wreck: 0,
    unknown: 0,
    contaminated: 0,
  };
  for (const e of Object.values(table)) {
    t[e.state] += 1;
    if (e.contaminated) t.contaminated += 1;
  }
  return t;
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

type AuditOutput = Awaited<ReturnType<typeof audit>>;

/**
 * Structural invariants that hold for every conforming result: the summary
 * equals the tally taken over `packages`, every package carries an evidence
 * trail stamped at the reference clock, and no package lands in `unknown`
 * (every registry fixture was served — a miss would have thrown
 * `FixtureNotFoundError` and produced a "no signal" package instead).
 */
function assertInvariants(
  result: AuditOutput,
  expectedPackages: number
): void {
  expect(result.packages).toHaveLength(expectedPackages);
  const t = { alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 };
  for (const p of result.packages) {
    t[p.state] += 1;
    if (p.contaminated) t.contaminated += 1;
  }
  expect(result.summary).toEqual(t);
  expect(t.alive + t.adrift + t.wreck + t.unknown).toBe(
    result.packages.length
  );
  expect(result.summary.unknown).toBe(0);
  for (const p of result.packages) {
    expect(p.evidence.length).toBeGreaterThan(0);
    for (const e of p.evidence) {
      expect(e.observed_at).toBe(CAPTURED_AT);
      expect(e.source_url).toMatch(/^[a-z][a-z0-9+.-]*:\/\//i);
    }
    expect(p.epitaph.length).toBeGreaterThan(0);
  }
}

/** Apply a derived expectation table to an audit result. */
function assertExpectedStates(
  result: AuditOutput,
  table: Record<string, Expected>
): void {
  expect(new Set(result.packages.map((p) => p.entry.name))).toEqual(
    new Set(Object.keys(table))
  );
  for (const [name, exp] of Object.entries(table)) {
    const pkg = result.packages.find((p) => p.entry.name === name);
    expect(pkg, `package ${name} present in result`).toBeDefined();
    if (!pkg) continue;
    expect(pkg.state, `${name} state`).toBe(exp.state);
    expect(pkg.contaminated, `${name} contaminated`).toBe(
      exp.contaminated ?? false
    );
    if (exp.ringCount !== undefined) {
      expect(pkg.ringCount, `${name} ringCount`).toBe(exp.ringCount);
    } else {
      expect(pkg.ringCount, `${name} ringCount`).toBe(0);
    }
    if (exp.wreckReason !== undefined) {
      expect(pkg.wreckReason, `${name} wreckReason`).toBe(exp.wreckReason);
    }
    if (exp.successor !== undefined) {
      expect(pkg.successor?.name, `${name} successor`).toBe(exp.successor);
    }
    if (exp.lastPublishedAt !== undefined) {
      expect(pkg.lastPublishedAt, `${name} lastPublishedAt`).toBe(
        exp.lastPublishedAt
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Full-round acceptance (Req 9.4, 9.5, 8.5)
// ---------------------------------------------------------------------------

describe("audit() — full-round fixture acceptance (Req 9.4, 9.5)", () => {
  it("requirements.txt sample: schema-valid, invariants hold (Req 8.5)", async () => {
    const manifest = await readFixture("sample-requirements.txt");
    const result = await audit(manifest, "requirements.txt", makeAuditDeps());
    // audit() validates every result against audit-schema.json before it
    // resolves; reaching here means the result conforms.
    assertInvariants(result, 15);
    expect(result.warnings).toEqual([]);
    expect(result.packages.every((p) => p.entry.ecosystem === "pypi")).toBe(
      true
    );
  });

  it("package.json sample: schema-valid, invariants hold (Req 8.5)", async () => {
    const manifest = await readFixture("sample-package.json");
    const result = await audit(manifest, "package.json", makeAuditDeps());
    assertInvariants(result, 15);
    expect(result.warnings).toEqual([]);
    expect(result.packages.every((p) => p.entry.ecosystem === "npm")).toBe(
      true
    );
  });

  it("requirements.txt sample: every package matches its fixture-derived state", async () => {
    const manifest = await readFixture("sample-requirements.txt");
    const result = await audit(manifest, "requirements.txt", makeAuditDeps());
    assertExpectedStates(result, PYPI_EXPECTED);
    expect(result.summary).toEqual(tally(PYPI_EXPECTED));
  });

  it("package.json sample: every package matches its fixture-derived state", async () => {
    const manifest = await readFixture("sample-package.json");
    const result = await audit(manifest, "package.json", makeAuditDeps());
    assertExpectedStates(result, NPM_EXPECTED);
    expect(result.summary).toEqual(tally(NPM_EXPECTED));
  });

  // --- The four fixed key-package assertions ------------------------------

  it("nose 1.3.7 is a presumed wreck, survived by pytest, never 'dead'", async () => {
    const manifest = await readFixture("sample-requirements.txt");
    const result = await audit(manifest, "requirements.txt", makeAuditDeps());
    const nose = result.packages.find((p) => p.entry.name === "nose");
    expect(nose?.state).toBe("wreck");
    expect(nose?.wreckReason).toBe("presumed");
    expect(nose?.contaminated).toBe(false);
    expect(nose?.successor?.name).toBe("pytest");
    expect(nose?.epitaph).toContain("Presumed lost");
    expect(nose?.epitaph).toContain("Survived by pytest.");
    // Core rule: age alone is never "dead" (evidence, not verdicts).
    expect(nose?.epitaph).not.toContain("dead");
  });

  it("pycrypto 2.6.1 is a contaminated presumed wreck", async () => {
    const manifest = await readFixture("sample-requirements.txt");
    const result = await audit(manifest, "requirements.txt", makeAuditDeps());
    const pycrypto = result.packages.find(
      (p) => p.entry.name === "pycrypto"
    );
    expect(pycrypto?.state).toBe("wreck");
    expect(pycrypto?.contaminated).toBe(true);
    expect(pycrypto?.ringCount).toBe(2); // 4 advisories (3–5 → 2 rings)
    expect(pycrypto?.successor?.name).toBe("pycryptodome");
  });

  it("request 2.88.0 is a deprecated, contaminated wreck", async () => {
    const manifest = await readFixture("sample-package.json");
    const result = await audit(manifest, "package.json", makeAuditDeps());
    const request = result.packages.find(
      (p) => p.entry.name === "request"
    );
    expect(request?.state).toBe("wreck");
    expect(request?.wreckReason).toBe("deprecated");
    expect(request?.signalDetail).toContain("request has been deprecated");
    expect(request?.contaminated).toBe(true);
    expect(request?.successor?.name).toBe("got");
  });

  it("left-pad 1.3.0 is a deprecated wreck", async () => {
    const manifest = await readFixture("sample-package.json");
    const result = await audit(manifest, "package.json", makeAuditDeps());
    const leftPad = result.packages.find((p) => p.entry.name === "left-pad");
    expect(leftPad?.state).toBe("wreck");
    expect(leftPad?.wreckReason).toBe("deprecated");
    expect(leftPad?.signalDetail).toContain("padStart");
    expect(leftPad?.contaminated).toBe(false);
  });

  // --- No live network request is ever issued (Req 9.4) --------------------

  it("the fixture adapter throws FixtureNotFoundError naming the URL for any unfixtureed request", async () => {
    const fetch = makeFixtureFetch(makeNodeLoader());
    const badUrl = "https://pypi.org/pypi/definitely-not-captured/json";
    await expect(fetch(badUrl)).rejects.toThrow(FixtureNotFoundError);
    await expect(fetch(badUrl)).rejects.toThrow(
      new RegExp(badUrl.replace(/\./g, "\\."))
    );
  });

  it("no registry or OSV request missed its fixture during the full rounds", async () => {
    // A fixture miss would surface as an `unknown` package ("no signal") —
    // both manifests answer every request, so unknown must be exactly 0
    // and no warning may mention a failed request.
    const reqs = await readFixture("sample-requirements.txt");
    const pkg = await readFixture("sample-package.json");
    const a = await audit(reqs, "requirements.txt", makeAuditDeps());
    const b = await audit(pkg, "package.json", makeAuditDeps());
    for (const result of [a, b]) {
      expect(result.summary.unknown).toBe(0);
      expect(
        result.warnings.filter((w) => /failed|error|404/i.test(w))
      ).toEqual([]);
      for (const p of result.packages) {
        for (const e of p.evidence) {
          expect(e.fact).not.toMatch(/404|failed/i);
        }
      }
    }
  });

  // --- Manifest edge cases (kept from the 11.6 schema tests) ---------------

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
// Web prerequisites: injected successors and advisoryCount
// ---------------------------------------------------------------------------

describe("audit() — injected successors and advisoryCount", () => {
  it("uses deps.successors instead of reading the file", async () => {
    const manifest = await readFixture("sample-requirements.txt");
    const injected = {
      successors: {
        nose: { name: "injected-successor", source_url: "https://example.org/x" },
      },
    };
    const result = await audit(manifest, "requirements.txt", {
      ...makeAuditDeps(),
      successors: injected,
    });
    const nose = result.packages.find((p) => p.entry.name === "nose");
    expect(nose?.successor).toEqual({
      name: "injected-successor",
      source_url: "https://example.org/x",
    });
    // Entries absent from the injected map get no successor.
    const pycrypto = result.packages.find((p) => p.entry.name === "pycrypto");
    expect(pycrypto?.successor).toBeUndefined();
  });

  it("advisoryCount matches the evidence advisory list and the ring mapping", async () => {
    const manifest = await readFixture("sample-requirements.txt");
    const result = await audit(manifest, "requirements.txt", makeAuditDeps());
    const byName = (n: string) => result.packages.find((p) => p.entry.name === n);
    expect(byName("pycrypto")?.advisoryCount).toBe(4);
    expect(byName("flask")?.advisoryCount).toBe(2);
    expect(byName("nose")?.advisoryCount).toBe(0);
    for (const p of result.packages) {
      expect(Number.isInteger(p.advisoryCount)).toBe(true);
      expect(p.contaminated).toBe(p.advisoryCount > 0);
      const rings = p.advisoryCount >= 6 ? 3 : p.advisoryCount >= 3 ? 2 : p.advisoryCount >= 1 ? 1 : 0;
      expect(p.ringCount).toBe(rings);
    }
  });
});

describe("audit schema — advisoryCount", () => {
  it("requires advisoryCount as a non-negative integer", async () => {
    const { validateAuditResult } = await import("./validate.js");
    const manifest = await readFixture("sample-requirements.txt");
    const result = await audit(manifest, "requirements.txt", makeAuditDeps());
    await expect(validateAuditResult(result)).resolves.toBeUndefined();
    const { advisoryCount: _omit, ...rest } = result.packages[0];
    await expect(
      validateAuditResult({ ...result, packages: [rest] }),
    ).rejects.toThrow(/advisoryCount/);
    await expect(
      validateAuditResult({
        ...result,
        packages: [{ ...result.packages[0], advisoryCount: -1 }],
      }),
    ).rejects.toThrow(/advisoryCount/);
  });
});
