// SPDX-License-Identifier: AGPL-3.0-only

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import type { Entry } from "../parsers/types.js";
import type { FetchFn } from "./types.js";
import type { CoreDeps } from "./types.js";
import {
  fetchOsvData,
  fetchOsvDataDetailed,
  fetchOsvVulnDetail,
} from "./osv.js";
import type { EvidenceItem } from "../scoring/scorer.js";
import { makeFixtureFetch } from "./fixture-fetch.js";

// ---------------------------------------------------------------------------
// Test-only loader: reads fixture files via node:fs, resolving paths relative
// to the repo root (same pattern as fixture-fetch.test.ts).
// ---------------------------------------------------------------------------

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function makeNodeLoader() {
  return async (fixturePath: string): Promise<unknown> => {
    const absPath = join(repoRoot, fixturePath);
    const text = await readFile(absPath, "utf-8");
    return JSON.parse(text) as unknown;
  };
}

// ---------------------------------------------------------------------------
// CoreDeps helpers
// ---------------------------------------------------------------------------

const FIXED_NOW = 1_700_000_000_000; // 2023-11-14T22:13:20Z

/** Trivial in-memory cache with a TTL check against the fixed clock. */
function makeCache() {
  const store = new Map<string, { body: string; expiresAt: number }>();
  return {
    get(url: string): string | undefined {
      const hit = store.get(url);
      if (hit === undefined) return undefined;
      if (hit.expiresAt <= FIXED_NOW) {
        store.delete(url);
        return undefined;
      }
      return hit.body;
    },
    set(url: string, body: string, ttlMs: number): void {
      store.set(url, { body, expiresAt: FIXED_NOW + ttlMs });
    },
    /** Test helper: expose the underlying store. */
    _store: store,
  };
}

/**
 * Build fresh CoreDeps around a given fetch.  Always fresh per test — the
 * batch cache key includes the body hash, so a shared cache would leak
 * between tests.
 */
function makeDeps(fetch: FetchFn): CoreDeps {
  return {
    fetch,
    clock: { now: () => FIXED_NOW },
    cache: makeCache(),
  };
}

/** A fetch that never answers successfully — guard against accidental calls. */
const failingFetch: FetchFn = async () => {
  throw new Error("unexpected network call");
};

// ---------------------------------------------------------------------------
// Shared fixtures / mock fetch
// ---------------------------------------------------------------------------

/** A realistic mixed manifest: two pinned PyPI, two pinned npm, one unpinned. */
function mixedEntries(): Entry[] {
  return [
    { name: "requests", ecosystem: "pypi", pinnedVersion: "2.28.0" },
    { name: "flask", ecosystem: "pypi", pinnedVersion: "2.3.0" },
    { name: "express", ecosystem: "npm", pinnedVersion: "4.18.2" },
    { name: "left-pad", ecosystem: "npm", pinnedVersion: "1.3.0" },
  ];
}

interface CapturedCall {
  url: string;
  init: RequestInit | undefined;
}

/**
 * Mock fetch that records every call and answers the querybatch URL with a
 * programmable response.  Advisories are returned in query order.
 */
function makeBatchFetch(options: {
  status?: number;
  body?: () => string;
  reject?: boolean;
}) {
  const calls: CapturedCall[] = [];
  const fetch: FetchFn = async (url, init) => {
    calls.push({ url, init });
    if (url !== "https://api.osv.dev/v1/querybatch") {
      throw new Error(`unexpected URL: ${url}`);
    }
    if (options.reject) {
      throw new Error("network down");
    }
    const status = options.status ?? 200;
    if (status !== 200) {
      return new Response("server error", { status });
    }
    return new Response(options.body?.() ?? "{}", {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetch, calls };
}

// ---------------------------------------------------------------------------
// Req 5.1 — one batch request for all pinned packages
// ---------------------------------------------------------------------------

describe("fetchOsvDataDetailed — batch request (Req 5.1, 5.2)", () => {
  it("issues exactly one POST to the querybatch endpoint for all pinned packages", async () => {
    // One advisory for each query, in order.
    const response = {
      results: [
        { vulns: [{ id: "PYSEC-0001" }, { id: "GHSA-py-0002" }] },
        { vulns: [] },
        { vulns: [{ id: "GHSA-npm-0003" }] },
        { vulns: [] },
      ],
    };
    const { fetch, calls } = makeBatchFetch({
      body: () => JSON.stringify(response),
    });
    const deps = makeDeps(fetch);

    const result = await fetchOsvDataDetailed(mixedEntries(), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.osv.dev/v1/querybatch");
    expect(calls[0].init?.method).toBe("POST");

    const body = JSON.parse(String(calls[0].init?.body)) as {
      queries: Array<{ package: { name: string; ecosystem: string }; version: string }>;
    };
    expect(body.queries).toHaveLength(4);
    // Ecosystem names mapped to OSV's spelling.
    expect(body.queries).toEqual([
      { package: { name: "requests", ecosystem: "PyPI" }, version: "2.28.0" },
      { package: { name: "flask", ecosystem: "PyPI" }, version: "2.3.0" },
      { package: { name: "express", ecosystem: "npm" }, version: "4.18.2" },
      { package: { name: "left-pad", ecosystem: "npm" }, version: "1.3.0" },
    ]);

    // Advisory IDs mapped back to the right keys.
    expect(result.advisories.get("pypi:requests")).toEqual([
      "PYSEC-0001",
      "GHSA-py-0002",
    ]);
    expect(result.advisories.get("pypi:flask")).toEqual([]);
    expect(result.advisories.get("npm:express")).toEqual(["GHSA-npm-0003"]);
    expect(result.advisories.get("npm:left-pad")).toEqual([]);
    expect(result.unknownStatus.size).toBe(0);

    // Evidence records the advisories for contaminated packages.
    const evidenceText = result.evidence
      .map((e) => e.fact)
      .join("\n");
    expect(evidenceText).toContain("PYSEC-0001");
    expect(evidenceText).toContain("requests 2.28.0");
  });

  it("fetchOsvData returns just the advisories map keyed by <ecosystem>:<name>", async () => {
    const response = {
      results: [
        { vulns: [{ id: "PYSEC-0001" }] },
        { vulns: [] },
        { vulns: [] },
        { vulns: [{ id: "GHSA-npm-0003" }] },
      ],
    };
    const { fetch } = makeBatchFetch({ body: () => JSON.stringify(response) });

    const advisories = await fetchOsvData(mixedEntries(), makeDeps(fetch));

    expect(advisories.get("pypi:requests")).toEqual(["PYSEC-0001"]);
    expect(advisories.get("pypi:flask")).toEqual([]);
    expect(advisories.get("npm:express")).toEqual([]);
    expect(advisories.get("npm:left-pad")).toEqual(["GHSA-npm-0003"]);
  });
});

// ---------------------------------------------------------------------------
// Req 5.3 — unpinned packages are skipped
// ---------------------------------------------------------------------------

describe("fetchOsvDataDetailed — unpinned entries (Req 5.3)", () => {
  it("does not query unpinned packages and records an evidence item", async () => {
    const entries: Entry[] = [
      { name: "requests", ecosystem: "pypi", pinnedVersion: "2.28.0" },
      { name: "six", ecosystem: "pypi" }, // unpinned
      { name: "express", ecosystem: "npm", pinnedVersion: "4.18.2" },
      { name: "lodash", ecosystem: "npm", range: "^4.0.0" }, // unpinned
    ];
    const { fetch, calls } = makeBatchFetch({
      body: () => JSON.stringify({ results: [{ vulns: [] }, { vulns: [] }] }),
    });

    const result = await fetchOsvDataDetailed(entries, makeDeps(fetch));

    const body = JSON.parse(String(calls[0].init?.body)) as {
      queries: Array<{ package: { name: string } }>;
    };
    expect(body.queries).toHaveLength(2);
    expect(body.queries.map((q) => q.package.name)).toEqual([
      "requests",
      "express",
    ]);

    // The unpinned packages get no advisory key.
    expect(result.advisories.has("pypi:six")).toBe(false);
    expect(result.advisories.has("npm:lodash")).toBe(false);

    // Evidence explains the skip for each unpinned entry.
    const skipFacts = result.evidence.filter((e) =>
      /no pinned version/i.test(e.fact)
    );
    expect(skipFacts).toHaveLength(2);
    expect(skipFacts.map((e) => e.fact).join("\n")).toContain("six (pypi)");
    expect(skipFacts.map((e) => e.fact).join("\n")).toContain("lodash (npm)");
    expect(skipFacts[0].source_url).toBe("https://api.osv.dev/v1/querybatch");
    expect(skipFacts[0].observed_at).toBe(
      new Date(FIXED_NOW).toISOString()
    );
  });

  it("issues no request at all when no entry is pinned", async () => {
    const entries: Entry[] = [
      { name: "six", ecosystem: "pypi" },
      { name: "lodash", ecosystem: "npm", range: "^4.0.0" },
    ];
    const { fetch, calls } = makeBatchFetch({ body: () => "{}" });

    const result = await fetchOsvDataDetailed(entries, makeDeps(fetch));

    expect(calls).toHaveLength(0);
    expect(result.advisories.size).toBe(0);
    expect(result.unknownStatus.size).toBe(0);
    expect(result.evidence).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Batch failure handling — never throws
// ---------------------------------------------------------------------------

describe("fetchOsvDataDetailed — batch failure (Req 5.4)", () => {
  const entries = mixedEntries;

  it("marks all packages unknown when fetch rejects", async () => {
    const { fetch } = makeBatchFetch({ reject: true });

    const result = await fetchOsvDataDetailed(entries(), makeDeps(fetch));

    expect(result.unknownStatus).toEqual(
      new Set(["pypi:requests", "pypi:flask", "npm:express", "npm:left-pad"])
    );
    for (const key of ["pypi:requests", "pypi:flask", "npm:express", "npm:left-pad"]) {
      expect(result.advisories.get(key)).toEqual([]);
    }
    const failure = result.evidence.find((e) =>
      /querybatch request failed/i.test(e.fact)
    );
    expect(failure).toBeDefined();
    expect(failure?.source_url).toBe("https://api.osv.dev/v1/querybatch");
  });

  it("marks all packages unknown on a non-OK HTTP status", async () => {
    const { fetch } = makeBatchFetch({ status: 503 });

    const result = await fetchOsvDataDetailed(entries(), makeDeps(fetch));

    expect(result.unknownStatus.size).toBe(4);
    const failure = result.evidence.find((e) => /HTTP 503/.test(e.fact));
    expect(failure).toBeDefined();
  });

  it("marks all packages unknown when the response is not valid JSON", async () => {
    const { fetch } = makeBatchFetch({ body: () => "<html>not json</html>" });

    const result = await fetchOsvDataDetailed(entries(), makeDeps(fetch));

    expect(result.unknownStatus.size).toBe(4);
    const failure = result.evidence.find((e) =>
      /could not be parsed as JSON/i.test(e.fact)
    );
    expect(failure).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Req 5.5 — advisory detail
// ---------------------------------------------------------------------------

describe("fetchOsvVulnDetail (Req 5.5)", () => {
  it("fetches the advisory document with a GET to /v1/vulns/<id>", async () => {
    const calls: CapturedCall[] = [];
    const fetch: FetchFn = async (url, init) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({ id: "GHSA-test-0001-abcd", summary: "Test advisory" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const doc = (await fetchOsvVulnDetail(
      "GHSA-test-0001-abcd",
      makeDeps(fetch)
    )) as { id: string };

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "https://api.osv.dev/v1/vulns/GHSA-test-0001-abcd"
    );
    expect(calls[0].init?.method).toBeUndefined(); // GET by default
    expect(doc.id).toBe("GHSA-test-0001-abcd");
  });

  it("serves the detail from the cache on a second call", async () => {
    let callCount = 0;
    const fetch: FetchFn = async (url) => {
      callCount++;
      return new Response(JSON.stringify({ id: url.slice(-4) }), {
        status: 200,
      });
    };
    const deps = makeDeps(fetch);

    await fetchOsvVulnDetail("GHSA-1", deps);
    await fetchOsvVulnDetail("GHSA-1", deps);

    expect(callCount).toBe(1);
  });

  it("returns null without throwing when the detail request fails (HTTP error)", async () => {
    const evidence: EvidenceItem[] = [];
    const fetch: FetchFn = async () => new Response("gone", { status: 404 });

    const doc = await fetchOsvVulnDetail("GHSA-missing", makeDeps(fetch), evidence);

    expect(doc).toBeNull();
    expect(evidence).toHaveLength(1);
    expect(evidence[0].fact).toContain("HTTP 404");
    expect(evidence[0].source_url).toBe(
      "https://api.osv.dev/v1/vulns/GHSA-missing"
    );
  });

  it("returns null without throwing when the detail fetch rejects", async () => {
    const evidence: EvidenceItem[] = [];
    const fetch: FetchFn = async () => {
      throw new Error("network down");
    };

    const doc = await fetchOsvVulnDetail("GHSA-any", makeDeps(fetch), evidence);

    expect(doc).toBeNull();
    expect(evidence[0].fact).toContain("network down");
  });

  it("returns null when the detail response is not valid JSON", async () => {
    const fetch: FetchFn = async () =>
      new Response("<not json>", { status: 200 });

    const doc = await fetchOsvVulnDetail("GHSA-bad", makeDeps(fetch));

    expect(doc).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Fixture-mode integration (recorded responses, no network)
// ---------------------------------------------------------------------------

describe("OSV client against recorded fixtures", () => {
  it("resolves the batch fixture for requests 2.28.0 and maps the recorded advisories", async () => {
    const deps = makeDeps(makeFixtureFetch(makeNodeLoader()));
    const entries: Entry[] = [
      { name: "requests", ecosystem: "pypi", pinnedVersion: "2.28.0" },
    ];

    const result = await fetchOsvDataDetailed(entries, deps);

    expect(result.advisories.get("pypi:requests")).toEqual([
      "GHSA-9hjg-9r4m-mvj7",
      "GHSA-9wx4-h78v-vm56",
      "GHSA-gc5v-m9x4-r6x2",
      "GHSA-j8r2-6x86-q33q",
      "PYSEC-2023-74",
      "PYSEC-2026-1872",
      "PYSEC-2026-1873",
      "PYSEC-2026-2275",
    ]);
    expect(result.unknownStatus.size).toBe(0);
    const adv = result.evidence.find((e) =>
      e.fact.includes("GHSA-9hjg-9r4m-mvj7")
    );
    expect(adv).toBeDefined();
  });

  it("resolves the advisory detail fixture for GHSA-j8r2-6x86-q33q", async () => {
    const deps = makeDeps(makeFixtureFetch(makeNodeLoader()));

    const doc = (await fetchOsvVulnDetail(
      "GHSA-j8r2-6x86-q33q",
      deps
    )) as { id: string; summary: string };

    expect(doc.id).toBe("GHSA-j8r2-6x86-q33q");
    expect(doc.summary).toBe(
      "Unintended leak of Proxy-Authorization header in requests"
    );
  });

  it("batch is served from cache on a repeated call with the same deps", async () => {
    let underlying = 0;
    const nodeLoader = async (fixturePath: string) => {
      underlying++;
      const absPath = join(repoRoot, fixturePath);
      return JSON.parse(await readFile(absPath, "utf-8")) as unknown;
    };
    const deps = makeDeps(makeFixtureFetch(nodeLoader));
    const entries: Entry[] = [
      { name: "requests", ecosystem: "pypi", pinnedVersion: "2.28.0" },
    ];

    const first = await fetchOsvDataDetailed(entries, deps);
    const second = await fetchOsvDataDetailed(entries, deps);

    expect(underlying).toBe(1); // only the first call hit the loader
    expect(second.advisories.get("pypi:requests")).toEqual(
      first.advisories.get("pypi:requests")
    );
  });

  it("unknown-status packages emerge when an entry has no fixture (integration shape)", async () => {
    // The fixture adapter throws for unknown packages; a rejected fetch is
    // the equivalent failure mode, verified here with the real client wiring.
    const fetch: FetchFn = async () => {
      throw new Error("DNS failure");
    };
    const deps = makeDeps(fetch);
    const entries: Entry[] = [
      { name: "no-such-package", ecosystem: "pypi", pinnedVersion: "0.0.1" },
    ];

    const result = await fetchOsvDataDetailed(entries, deps);

    expect(result.unknownStatus).toEqual(new Set(["pypi:no-such-package"]));
  });

  it("failingFetch guard: the client makes no spurious requests for an empty manifest", async () => {
    const result = await fetchOsvDataDetailed([], makeDeps(failingFetch));
    expect(result.advisories.size).toBe(0);
    expect(result.evidence).toHaveLength(0);
  });
});
