// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from "vitest";
import { fetchNpmDataDetailed } from "./npm.js";
import { fetchPypiDataDetailed } from "./pypi.js";
import type { Cache, CoreDeps, FetchFn } from "./types.js";

function deps(fetch: FetchFn): CoreDeps {
  const store = new Map<string, string>();
  const cache: Cache = {
    get: (u) => store.get(u),
    set: (u, b) => void store.set(u, b),
  };
  return { fetch, clock: { now: () => Date.parse("2026-12-01T00:00:00Z") }, cache };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const BAD = [
  "javascript:alert(1)",
  "data:text/html,x",
  "ftp://example.com/r",
  "file:///etc/passwd",
  "//example.com/r",
  "https://example.com/a b",
  "https://example.com/a\tb",
  "https://example.com/a\nb",
];

function npmFetch(repository: unknown): FetchFn {
  return async (url) => {
    if (url.endsWith("/latest")) {
      return json({ name: "p", version: "1.0.0", repository });
    }
    return json({
      name: "p",
      "dist-tags": { latest: "1.0.0" },
      time: { "1.0.0": "2026-01-01T00:00:00.000Z" },
      repository,
    });
  };
}

function pypiFetch(info: Record<string, unknown>): FetchFn {
  return async () =>
    json({
      info: { name: "p", version: "1.0.0", ...info },
      urls: [{ upload_time_iso_8601: "2026-01-01T00:00:00Z" }],
      releases: { "1.0.0": [{ upload_time_iso_8601: "2026-01-01T00:00:00Z" }] },
    });
}

describe("npm client drops unsafe repository URLs", () => {
  it.each(BAD)("drops %j", async (bad) => {
    for (const repo of [{ url: bad }, bad]) {
      const { data } = await fetchNpmDataDetailed("p", undefined, deps(npmFetch(repo)));
      expect(data).not.toBeNull();
      expect(data!.repositoryUrl).toBeUndefined();
    }
  });

  it("keeps ordinary https URLs and normalised shorthands", async () => {
    const run = async (repo: unknown) =>
      (await fetchNpmDataDetailed("p", undefined, deps(npmFetch(repo)))).data!.repositoryUrl;
    expect(await run({ url: "https://github.com/o/r" })).toBe("https://github.com/o/r");
    expect(await run("github:o/r")).toBe("https://github.com/o/r");
    expect(await run("o/r")).toBe("https://github.com/o/r");
  });
});

describe("PyPI client drops unsafe repository URLs", () => {
  it.each(BAD)("drops %j from project_urls and home_page", async (bad) => {
    const { data } = await fetchPypiDataDetailed(
      "p",
      undefined,
      deps(pypiFetch({ project_urls: { Source: bad, Repository: bad }, home_page: bad }))
    );
    expect(data).not.toBeNull();
    expect(data!.repositoryUrl).toBeUndefined();
  });

  it("skips an unsafe preferred URL and falls back to the next safe one", async () => {
    const { data } = await fetchPypiDataDetailed(
      "p",
      undefined,
      deps(
        pypiFetch({
          project_urls: { Repository: "javascript:alert(1)", Source: "https://github.com/o/r" },
        })
      )
    );
    expect(data!.repositoryUrl).toBe("https://github.com/o/r");
  });
});
