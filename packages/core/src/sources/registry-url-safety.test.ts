// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { safeRegistryUrl } from "./safe-url.js";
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

  it.each([
    ["git+https://github.com/o/r.git", "https://github.com/o/r"],
    ["git+https://user:pass@github.com/o/r.git", "https://github.com/o/r"],
    ["git+ssh://git@github.com/o/r.git", "https://github.com/o/r"],
    ["git+ssh://git@github.com:22/o/r", "https://github.com/o/r"],
    ["git://github.com/o/r.git", "https://github.com/o/r"],
    ["git://github.com/o/r", "https://github.com/o/r"],
    ["git@github.com:o/r.git", "https://github.com/o/r"],
    ["git@gitlab.com:grp/sub/r.git", "https://gitlab.com/grp/sub/r"],
    ["github:o/r.git", "https://github.com/o/r"],
    ["git+http://example.com/o/r.git", "https://example.com/o/r"],
    ["ssh://git@host.com/o/r", "https://host.com/o/r"],
    ["https://u:p@github.com/o/r", "https://github.com/o/r"],
  ])("maps %j to %j", async (raw, expected) => {
    for (const repo of [{ url: raw }, raw]) {
      const { data } = await fetchNpmDataDetailed("p", undefined, deps(npmFetch(repo)));
      expect(data!.repositoryUrl).toBe(expected);
    }
  });

  it.each([
    "git+javascript:alert(1)",
    "git+file:///etc/passwd",
    "git+ftp://example.com/o/r",
    "git@",
    "git@host",
    "git+ssh://",
    "git+https://exa mple.com/o/r",
    "git+https://example.com/o/r\n",
    "foo@git@host:o/r",
  ])("leaves %j undefined where it cannot be mapped", async (raw) => {
    const { data } = await fetchNpmDataDetailed("p", undefined, deps(npmFetch(raw)));
    expect(data!.repositoryUrl).toBeUndefined();
  });
});

describe("npm repository mapping properties", () => {
  const run = async (raw: string) =>
    (await fetchNpmDataDetailed("p", undefined, deps(npmFetch(raw)))).data!.repositoryUrl;

  const seg = fc.stringMatching(/^[A-Za-z0-9_.-]{1,12}$/);
  const host = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}\.[a-z]{2,5}$/);
  const mappable = fc.oneof(
    fc.tuple(host, seg, seg, fc.constantFrom("", ".git")).map(([h, o, r, g]) => `git+https://${h}/${o}/${r}${g}`),
    fc.tuple(host, seg, seg, fc.constantFrom("", ".git")).map(([h, o, r, g]) => `git+ssh://git@${h}/${o}/${r}${g}`),
    fc.tuple(host, seg, seg, fc.constantFrom("", ".git")).map(([h, o, r, g]) => `git://${h}/${o}/${r}${g}`),
    fc.tuple(host, seg, seg).map(([h, o, r]) => `git@${h}:${o}/${r}.git`),
    fc.tuple(seg, seg).map(([o, r]) => `github:${o}/${r}`),
    fc.tuple(seg, seg).map(([o, r]) => `${o}/${r}`)
  );

  it("mapped output is http(s), has no user-info, and passes safeRegistryUrl", async () => {
    await fc.assert(
      fc.asyncProperty(mappable, async (raw) => {
        const out = await run(raw);
        if (out === undefined) return; // dot-only segments may collapse; never unsafe
        expect(/^https?:\/\//.test(out)).toBe(true);
        expect(safeRegistryUrl(out)).toBe(out);
        const u = new URL(out);
        expect(u.username).toBe("");
        expect(u.password).toBe("");
      })
    );
  });

  it("hostile inputs never produce a non-http(s) URL or user-info", async () => {
    const hostile = fc.oneof(
      fc.string().map((s) => `git+javascript:${s}`),
      fc.string().map((s) => `git+data:${s}`),
      fc.tuple(fc.string(), fc.string(), host).map(([u, p, h]) => `git+https://${u}:${p}@${h}/o/r`),
      fc.tuple(host, fc.constantFrom("../..", "/../..", "/%2e%2e/..")).map(([h, t]) => `git://${h}/${t}`),
      fc.string().map((s) => `git@${s}`),
      fc.string()
    );
    await fc.assert(
      fc.asyncProperty(hostile, async (raw) => {
        const out = await run(raw);
        if (out === undefined) return;
        expect(/^https?:\/\//.test(out)).toBe(true);
        expect(safeRegistryUrl(out)).toBe(out);
        const u = new URL(out);
        expect(u.username).toBe("");
        expect(u.password).toBe("");
      })
    );
  });

  it("explicit hostile examples", async () => {
    expect(await run("git+javascript:alert(1)")).toBeUndefined();
    expect(await run("git+https://user:pass@host.com/o/r")).toBe("https://host.com/o/r");
    expect(await run("git://host.com/../..")).toBe("https://host.com/");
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
