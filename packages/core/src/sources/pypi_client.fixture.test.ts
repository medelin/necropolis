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
    expect(data!.latestVersion).toBe("2.34.2");
    // Earliest file upload time among the files of release 2.34.2.
    expect(data!.latestPublishedAt).toBe("2026-05-14T19:25:26.443000Z");
    expect(data!.pinnedYanked).toBe(false);
    expect(data!.isInactive).toBe(false);
    expect(data!.repositoryUrl).toBe("https://github.com/psf/requests");
    expect(data!.vulnerabilities).toEqual([
      "GHSA-j8r2-6x86-q33q",
      "PYSEC-2023-74",
      "GHSA-9wx4-h78v-vm56",
      "GHSA-9hjg-9r4m-mvj7",
      "GHSA-gc5v-m9x4-r6x2",
      "PYSEC-2026-1873",
      "PYSEC-2026-1872",
      "PYSEC-2026-2275",
    ]);
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("2.34.2");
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
    expect(data!.latestVersion).toBe("2.8.0");
    expect(data!.latestPublishedAt).toBe("2026-09-15T19:29:34.577402Z");
    expect(data!.pinnedYanked).toBeUndefined();
    expect(data!.isInactive).toBe(false);
    // No Repository/Source Code/Source project URL and no home_page.
    expect(data!.repositoryUrl).toBeUndefined();
    expect(calls).toBe(1);
  });

  it("3. flask (unpinned) — healthy", async () => {
    const { data } = await fetchPypiDataDetailed(
      "flask",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("3.1.3");
    expect(data!.latestPublishedAt).toBe("2026-02-19T05:00:56.027585Z");
    expect(data!.isInactive).toBe(false);
    expect(data!.repositoryUrl).toBe("https://github.com/pallets/flask/");
  });

  it("4. jinja2 (unpinned) — healthy", async () => {
    const { data } = await fetchPypiDataDetailed(
      "jinja2",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("3.1.6");
    expect(data!.latestPublishedAt).toBe("2025-03-05T20:05:00.369721Z");
    expect(data!.isInactive).toBe(false);
  });

  it("5. six (unpinned) — no release since Dec 2024, no explicit signal", async () => {
    const { data } = await fetchPypiDataDetailed(
      "six",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("1.17.0");
    expect(data!.latestPublishedAt).toBe("2024-12-04T17:35:26.475808Z");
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
    expect(data!.latestVersion).toBe("6.0.4");
    expect(data!.latestPublishedAt).toBe("2026-11-20T23:34:39.807190Z");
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
    expect(data!.latestPublishedAt).toBe("2015-06-02T09:12:32.961855Z");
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
    expect(data!.latestPublishedAt).toBe("2014-06-20T08:10:20.813938Z");
    expect(data!.vulnerabilities).toEqual([
      "PYSEC-2017-94",
      "PYSEC-2018-97",
      "GHSA-6528-wvf6-f6qg",
      "GHSA-cq27-v7xp-c356",
    ]);
    expect(data!.repositoryUrl).toBe("http://www.pycrypto.org/");
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("PYSEC-2017-94");
  });

  it("9. meld3 (unpinned) — Inactive classifier detected", async () => {
    const { data, evidence } = await fetchPypiDataDetailed(
      "meld3",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.isInactive).toBe(true);
    expect(data!.latestVersion).toBe("2.0.1");
    expect(data!.latestPublishedAt).toBe("2020-04-08T20:05:14.137364Z");
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("Development Status :: 7 - Inactive");
  });

  it("10. cryptography (pinned 37.0.3) — pinned release yanked with a reason", async () => {
    const { data, evidence } = await fetchPypiDataDetailed(
      "cryptography",
      "37.0.3",
      makeFixtureDeps()
    );
    expect(data!.pinnedYanked).toBe(true);
    expect(data!.yankReason).toBe("Regression in OpenSSL.");
    expect(data!.latestVersion).toBe("50.0.2");
    expect(data!.latestPublishedAt).toBe("2026-09-30T14:43:44.339921Z");
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("yanked");
    expect(facts).toContain("Regression in OpenSSL.");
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
    expect(evidence[0].observed_at).toBe("2026-12-01T13:46:52.117Z");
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
    expect(data!.latestVersion).toBe("2.34.2");
  });
});
