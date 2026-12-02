// SPDX-License-Identifier: AGPL-3.0-only

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { checkPackage } from "./check-package.js";
import * as core from "./index.js";
import { makeFixtureFetch } from "./sources/fixture-fetch.js";
import type { Cache, Clock, CoreDeps, FetchFn } from "./sources/types.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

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

/** Fixture-backed deps: every request is answered from `fixtures/` or throws. */
function makeDeps(fetch?: FetchFn): CoreDeps {
  const loader = async (p: string): Promise<unknown> =>
    JSON.parse(await readFile(join(repoRoot, p), "utf-8")) as unknown;
  return { fetch: fetch ?? makeFixtureFetch(loader), clock, cache: makeMemoryCache() };
}

describe("checkPackage()", () => {
  it("nose (pypi) is a presumed wreck with successor pytest", async () => {
    const r = await checkPackage("pypi", "nose", undefined, makeDeps());
    expect(r.state).toBe("wreck");
    expect(r.contaminated).toBe(false);
    expect(r.successor?.name).toBe("pytest");
    expect(r.epitaph).toContain("Survived by pytest.");
    expect(r.evidence.length).toBeGreaterThan(0);
  });

  it("pycrypto 2.6.1 (pypi) is a wreck, even when the OSV lookup has no fixture", async () => {
    const r = await checkPackage("pypi", "pycrypto", "2.6.1", makeDeps());
    expect(r.state).toBe("wreck");
    expect(r.successor?.name).toBe("pycryptodome");
  });

  it("request (npm) is a wreck with successor got", async () => {
    const r = await checkPackage("npm", "request", undefined, makeDeps());
    expect(r.state).toBe("wreck");
    expect(r.successor?.name).toBe("got");
    expect(r.evidence.some((e) => /deprecat/i.test(e.fact))).toBe(true);
  });

  it("request (npm, no version) has no evidence fact with an empty date", async () => {
    const r = await checkPackage("npm", "request", undefined, makeDeps());
    expect(r.state).toBe("wreck");
    for (const e of r.evidence) {
      expect(e.fact).not.toMatch(/published \.$/);
      expect(e.fact).not.toMatch(/published\s*[.,;]|""/);
    }
    const latest = r.evidence.find((e) => e.fact.includes("latest release of"));
    expect(latest?.fact).toBe('Registry npm: latest release of "request" is 2.88.2.');
  });

  it("express (npm) is alive and not contaminated", async () => {
    const r = await checkPackage("npm", "express", undefined, makeDeps());
    expect(r.state).toBe("alive");
    expect(r.contaminated).toBe(false);
    expect(r.ringCount).toBe(0);
  });

  it("undici (npm) is alive and not contaminated at the fixture capture date", async () => {
    const fixture = JSON.parse(
      await readFile(join(repoRoot, "fixtures/npm/undici-latest.json"), "utf-8")
    ) as { capturedAt: string };
    const capturedClock: Clock = { now: () => Date.parse(fixture.capturedAt) };
    const deps = { ...makeDeps(), clock: capturedClock };
    const r = await checkPackage("npm", "undici", undefined, deps);
    expect(r.state).toBe("alive");
    expect(r.contaminated).toBe(false);
    expect(r.ringCount).toBe(0);
  });

  it("a registry 404 yields unknown with the failed URL in a fact", async () => {
    const notFound: FetchFn = async () => new Response("{}", { status: 404 });
    const r = await checkPackage("npm", "no-such-package", undefined, makeDeps(notFound));
    expect(r.state).toBe("unknown");
    expect(r.contaminated).toBe(false);
    expect(r.evidence.some((e) => e.fact.includes("https://registry.npmjs.org/no-such-package"))).toBe(true);
  });

  it("a missing fixture yields unknown with a fact that names the URL", async () => {
    const r = await checkPackage("pypi", "not-in-fixtures", undefined, makeDeps());
    expect(r.state).toBe("unknown");
    expect(
      r.evidence.some((e) => e.fact.includes("https://pypi.org/pypi/not-in-fixtures/json"))
    ).toBe(true);
  });

  it("re-exports checkPackage from the package entry point", () => {
    expect(core.checkPackage).toBe(checkPackage);
  });
});
