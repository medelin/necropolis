// SPDX-License-Identifier: AGPL-3.0-only

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { makeFixtureFetch } from "./fixture-fetch.js";
import { fetchNpmData, fetchNpmDataDetailed } from "./npm.js";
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

/** Wrap the fixture FetchFn with a request counter. */
function countingFetch(): { fetch: FetchFn; calls: () => number } {
  let count = 0;
  const fixture = makeFixtureFetch(makeNodeLoader());
  const fetch: FetchFn = async (url, init) => {
    count++;
    return fixture(url, init);
  };
  return { fetch, calls: () => count };
}

// ---------------------------------------------------------------------------
// 10 fixture packages (Req 4.6)
// ---------------------------------------------------------------------------

describe("fetchNpmDataDetailed — fixture acceptance suite", () => {
  it("1. request (pinned 2.88.0) — deprecated latest and deprecated pinned, 2 requests", async () => {
    const { fetch, calls } = countingFetch();
    const { data, evidence } = await fetchNpmDataDetailed(
      "request",
      "2.88.0",
      makeFixtureDeps(fetch)
    );
    expect(data).not.toBeNull();
    expect(data!.latestVersion).toBe("2.88.2");
    expect(data!.latestPublishedAt).toBe("2020-02-11T16:35:36.122Z");
    expect(data!.deprecated).toBe(
      "request has been deprecated, see https://github.com/request/request/issues/3142"
    );
    expect(data!.deprecatedPinned).toBe(
      "request has been deprecated, see https://github.com/request/request/issues/3142"
    );
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
    expect(calls()).toBe(2);
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("2.88.2");
    expect(facts).toContain("deprecated");
  });

  it("2. tslint (unpinned) — deprecated latest, no full-document request", async () => {
    const { fetch, calls } = countingFetch();
    const { data, evidence } = await fetchNpmDataDetailed(
      "tslint",
      undefined,
      makeFixtureDeps(fetch)
    );
    expect(data).not.toBeNull();
    expect(data!.latestVersion).toBe("6.1.3");
    expect(data!.deprecated).toContain("TSLint has been deprecated");
    expect(data!.repositoryUrl).toBe("https://github.com/palantir/tslint.git");
    // Deprecated latest, unpinned: only the /latest request is issued.
    expect(calls()).toBe(1);
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("TSLint has been deprecated");
  });

  it("3. node-uuid (unpinned) — deprecated latest, no full-document request", async () => {
    const { fetch, calls } = countingFetch();
    const { data } = await fetchNpmDataDetailed(
      "node-uuid",
      undefined,
      makeFixtureDeps(fetch)
    );
    expect(data!.latestVersion).toBe("1.4.8");
    expect(data!.deprecated).toBe("Use uuid module instead");
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
    expect(calls()).toBe(1);
  });

  it("4. left-pad (unpinned) — deprecated latest, no full-document request", async () => {
    const { fetch, calls } = countingFetch();
    const { data, evidence } = await fetchNpmDataDetailed(
      "left-pad",
      undefined,
      makeFixtureDeps(fetch)
    );
    expect(data!.latestVersion).toBe("1.3.0");
    expect(data!.deprecated).toBe("use String.prototype.padStart()");
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
    // Deprecated latest, unpinned: only the /latest request is issued, so
    // the publish date of the latest version is unavailable (empty string).
    expect(data!.latestPublishedAt).toBe("");
    expect(calls()).toBe(1);
    const facts = evidence.map((e) => e.fact).join(" | ");
    expect(facts).toContain("deprecated");
  });

  it("5. colors (unpinned) — silent since 2019, healthy shape, 2 requests", async () => {
    const { fetch, calls } = countingFetch();
    const { data } = await fetchNpmDataDetailed(
      "colors",
      undefined,
      makeFixtureDeps(fetch)
    );
    expect(data!.latestVersion).toBe("1.4.0");
    expect(data!.latestPublishedAt).toBe("2019-09-22T23:46:07.522Z");
    expect(data!.deprecated).toBeUndefined();
    expect(data!.deprecatedPinned).toBeUndefined();
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
    expect(calls()).toBe(2);
  });

  it("6. express (unpinned) — healthy, recent release, 2 requests", async () => {
    const { fetch, calls } = countingFetch();
    const { data } = await fetchNpmDataDetailed(
      "express",
      undefined,
      makeFixtureDeps(fetch)
    );
    expect(data!.latestVersion).toBe("5.3.0");
    expect(data!.latestPublishedAt).toBe("2026-10-09T12:56:54.505Z");
    expect(data!.deprecated).toBeUndefined();
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
    expect(calls()).toBe(2);
  });

  it("7. lodash (unpinned) — healthy, extracts time-map publish date", async () => {
    const { data } = await fetchNpmDataDetailed(
      "lodash",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("4.18.1");
    expect(data!.latestPublishedAt).toBe("2026-04-01T21:01:20.458Z");
    expect(data!.deprecated).toBeUndefined();
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
  });

  it("8. ms (unpinned) — silent since 2020, extracts time-map publish date", async () => {
    const { data } = await fetchNpmDataDetailed(
      "ms",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("2.1.3");
    expect(data!.latestPublishedAt).toBe("2020-12-08T13:54:35.223Z");
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
  });

  it("9. chalk (unpinned) — healthy, 2026 release", async () => {
    const { data } = await fetchNpmDataDetailed(
      "chalk",
      undefined,
      makeFixtureDeps()
    );
    expect(data!.latestVersion).toBe("6.0.1");
    expect(data!.latestPublishedAt).toBe("2026-09-27T03:40:44.397Z");
    expect(data!.deprecated).toBeUndefined();
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
  });

  it("10. debug (pinned 4.3.4) — healthy latest, pinned version not deprecated", async () => {
    const { fetch, calls } = countingFetch();
    const { data } = await fetchNpmDataDetailed(
      "debug",
      "4.3.4",
      makeFixtureDeps(fetch)
    );
    expect(data!.latestVersion).toBe("4.4.3");
    expect(data!.latestPublishedAt).toBe("2025-09-13T17:25:19.732Z");
    expect(data!.deprecated).toBeUndefined();
    expect(data!.deprecatedPinned).toBeUndefined();
    expect(data!.repositoryUrl).toBeUndefined(); // git+/git: scheme rejected (safeRegistryUrl)
    expect(calls()).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Failure handling (Req 4.4, 4.5) — evidence, never a thrown error
// ---------------------------------------------------------------------------

describe("fetchNpmDataDetailed — failure paths", () => {
  it("404 on /latest: data null, evidence names the 404 and the URL, no second request", async () => {
    let calls = 0;
    const notFound: FetchFn = async () => {
      calls++;
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
      });
    };
    const { data, evidence } = await fetchNpmDataDetailed(
      "nonexistent-pkg",
      undefined,
      makeFixtureDeps(notFound)
    );
    expect(data).toBeNull();
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence[0].fact).toContain("404");
    expect(evidence[0].source_url).toBe(
      "https://registry.npmjs.org/nonexistent-pkg/latest"
    );
    expect(evidence[0].observed_at).toBe("2026-12-01T13:46:52.117Z");
    expect(calls).toBe(1);
  });

  it("network error: data null, evidence describes the failure without throwing", async () => {
    const offline: FetchFn = async () => {
      throw new TypeError("fetch failed: network unreachable");
    };
    const { data, evidence } = await fetchNpmDataDetailed(
      "express",
      undefined,
      makeFixtureDeps(offline)
    );
    expect(data).toBeNull();
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence[0].fact).toContain("network unreachable");
  });

  it("fetchNpmData wrapper mirrors the detailed result", async () => {
    const notFound: FetchFn = async () =>
      new Response("Not Found", { status: 404 });
    expect(
      await fetchNpmData(
        "nonexistent-pkg",
        undefined,
        makeFixtureDeps(notFound)
      )
    ).toBeNull();
    const data = await fetchNpmData("express", undefined, makeFixtureDeps());
    expect(data!.latestVersion).toBe("5.3.0");
    expect(data!.latestPublishedAt).toBe("2026-10-09T12:56:54.505Z");
  });
});
