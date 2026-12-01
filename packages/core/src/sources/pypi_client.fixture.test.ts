// SPDX-License-Identifier: AGPL-3.0-only

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { makeFixtureFetch } from "./fixture-fetch.js";
import {
  fetchPypiData,
  fetchPypiDataDetailed,
} from "./pypi.js";
import type { Cache, Clock, CoreDeps, FetchFn } from "./types.js";

// ---------------------------------------------------------------------------
// Test-only helpers (node:fs loader, fixed clock, in-memory cache)
// ---------------------------------------------------------------------------

/** Repo root resolved from this file's location (packages/core/src/sources → 4 levels up) */
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function makeNodeLoader() {
  return async (fixturePath: string): Promise<unknown> => {
    const absPath = join(repoRoot, fixturePath);
    const text = await readFile(absPath, "utf-8");
    return JSON.parse(text) as unknown;
  };
}

/** Capture date shared by every fixture (used as the deterministic clock). */
const CAPTURED_AT = Date.parse("2025-01-15T10:00:00Z");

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

/** CoreDeps wired to the fixture adapter — tests never touch the network. */
function makeFixtureDeps(fetch?: FetchFn): CoreDeps {
  return {
    fetch: fetch ?? makeFixtureFetch(makeNodeLoader()),
    clock,
    cache: makeMemoryCache(),
  };
}

// ---------------------------------------------------------------------------
// 10 fixture packages (Req 3.6)
// ---------------------------------------------------------------------------

describe("fetchPypiDataDetailed — fixture acceptance suite", () => {
  it("1. requests (pinned 2.28.0) — healthy, extracts latest release facts", async () => {
    const { data, evidence } = await fetchPypiDataDetailed(
      "requests",
      "2.28.0",
      makeFixtureDeps()
    );
    expect(data).not.toBeNull();
    expect(data!.latestVersion).toBe("2.32.3");
    // Earliest of the two files of release 2.32.3 (whl 15:39, sdist 15:37).
    expect(data!.latestPublishedAt).toBe("2024-05-29T15:37:23.379087Z");
    expect(data!.pinnedYanked).toBe(false);
    expect(data!.isInactive).toBe(false);
    expect(data!.repositoryUrl).toBe("https://github.com/psf/requests");
    expect(data!.vulnerabilities).toBeUndefined();
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("2.32.3");
  });

  it("2. urllib3 (unpinned) — issues only the unversioned request", async () => {
    let calls = 0;
    const counting: FetchFn = async (url, init) => {
      calls++;
      return makeFixtureFetch(makeNodeLoader())(url, init);
    };
    const { data } = await fetchPypiDataDetailed(
      "urllib3",
      undefined,
      makeFixtureDeps(counting)
    );
    expect(data).not.toBeNull();
    expect(data!.latestVersion).toBe("2.2.1");
    expect(data!.latestPublishedAt).toBe("2024-01-30T03:54:49.000000Z");
    expect(data!.pinnedYanked).toBeUndefined();
    expect(data!.isInactive).toBe(false);
    expect(data!.repositoryUrl).toBe("https://github.com/urllib3/urllib3");
    expect(calls).toBe(1);
  });

  it("3. flask (unpinned) — healthy", async () => {
    const { data } = await fetchPypiDataDetailed(
      "flask",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("3.0.3");
    expect(data!.latestPublishedAt).toBe("2024-04-30T11:31:12.000000Z");
    expect(data!.isInactive).toBe(false);
    expect(data!.repositoryUrl).toBe("https://github.com/pallets/flask");
  });

  it("4. jinja2 (unpinned) — healthy", async () => {
    const { data } = await fetchPypiDataDetailed(
      "jinja2",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("3.1.4");
    expect(data!.latestPublishedAt).toBe("2024-05-06T13:49:07.000000Z");
    expect(data!.isInactive).toBe(false);
  });

  it("5. six (unpinned) — silent since 2021, no explicit signal", async () => {
    const { data } = await fetchPypiDataDetailed(
      "six",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("1.16.0");
    expect(data!.latestPublishedAt).toBe("2021-01-02T21:56:00.000000Z");
    expect(data!.isInactive).toBe(false);
    expect(data!.pinnedYanked).toBeUndefined();
  });

  it("6. pyyaml (pinned 6.0.1) — healthy, versioned + unversioned requests", async () => {
    let calls = 0;
    const counting: FetchFn = async (url, init) => {
      calls++;
      return makeFixtureFetch(makeNodeLoader())(url, init);
    };
    const { data } = await fetchPypiDataDetailed(
      "pyyaml",
      "6.0.1",
      makeFixtureDeps(counting)
    );
    expect(data!.latestVersion).toBe("6.0.2");
    expect(data!.latestPublishedAt).toBe("2024-08-06T19:31:19.000000Z");
    expect(data!.pinnedYanked).toBe(false);
    expect(data!.repositoryUrl).toBe("https://github.com/yaml/pyyaml");
    expect(calls).toBe(2);
  });

  it("7. nose (pinned 1.3.7) — last transmission 2015, no explicit signal", async () => {
    const { data } = await fetchPypiDataDetailed(
      "nose",
      "1.3.7",
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("1.3.7");
    expect(data!.latestPublishedAt).toBe("2015-06-05T21:31:34.000000Z");
    expect(data!.pinnedYanked).toBe(false);
    expect(data!.isInactive).toBe(false);
  });

  it("8. pycrypto (pinned 2.6.1) — vulnerabilities recorded for the pinned version", async () => {
    const { data, evidence } = await fetchPypiDataDetailed(
      "pycrypto",
      "2.6.1",
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("2.6.1");
    expect(data!.latestPublishedAt).toBe("2013-10-20T16:05:04.000000Z");
    expect(data!.vulnerabilities).toEqual([
      "GHSA-7gc6-qh9c-wvq9",
      "PYSEC-2013-14",
    ]);
    expect(data!.repositoryUrl).toBe("https://github.com/dlitz/pycrypto");
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("GHSA-7gc6-qh9c-wvq9");
  });

  it("9. distribute (unpinned) — Inactive classifier detected", async () => {
    const { data, evidence } = await fetchPypiDataDetailed(
      "distribute",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.isInactive).toBe(true);
    expect(data!.latestVersion).toBe("0.7.3");
    expect(data!.latestPublishedAt).toBe("2013-07-05T16:19:53.000000Z");
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("Development Status :: 7 - Inactive");
  });

  it("10. driftwood (pinned 1.2.0) — pinned release yanked with a reason", async () => {
    const { data, evidence } = await fetchPypiDataDetailed(
      "driftwood",
      "1.2.0",
      makeFixtureDeps()
    );
    expect(data!.pinnedYanked).toBe(true);
    expect(data!.yankReason).toBe("critical bug in resolver loses files");
    expect(data!.latestVersion).toBe("1.3.0");
    expect(data!.latestPublishedAt).toBe("2024-11-02T09:11:02.000000Z");
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("yanked");
    expect(facts).toContain("critical bug in resolver loses files");
  });
});

// ---------------------------------------------------------------------------
// Failure handling (Req 3.4, 3.5) — evidence, never a thrown error
// ---------------------------------------------------------------------------

describe("fetchPypiDataDetailed — failure paths", () => {
  it("404 for both endpoints: data null, evidence names the 404 and the URL", async () => {
    const notFound: FetchFn = async () =>
      new Response("Not Found", { status: 404 });
    const { data, evidence } = await fetchPypiDataDetailed(
      "nonexistent-pkg",
      undefined,
      makeFixtureDeps(notFound)
    );
    expect(data).toBeNull();
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence[0].fact).toContain("404");
    expect(evidence[0].source_url).toBe(
      "https://pypi.org/pypi/nonexistent-pkg/json"
    );
    expect(evidence[0].observed_at).toBe("2025-01-15T10:00:00.000Z");
  });

  it("network error: data null, evidence describes the failure without throwing", async () => {
    const offline: FetchFn = async () => {
      throw new TypeError("fetch failed: network unreachable");
    };
    const { data, evidence } = await fetchPypiDataDetailed(
      "requests",
      undefined,
      makeFixtureDeps(offline)
    );
    expect(data).toBeNull();
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence[0].fact).toContain("network unreachable");
  });

  it("fetchPypiData wrapper mirrors the detailed result", async () => {
    const notFound: FetchFn = async () =>
      new Response("Not Found", { status: 404 });
    expect(
      await fetchPypiData("nonexistent-pkg", undefined, makeFixtureDeps(notFound))
    ).toBeNull();
    const data = await fetchPypiData(
      "requests",
      "2.28.0",
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("2.32.3");
  });
});
