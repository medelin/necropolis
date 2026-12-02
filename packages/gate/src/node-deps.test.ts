// SPDX-License-Identifier: AGPL-3.0-only
// node-deps tests with an injected fake fetch. No test reaches the network or the real ~/.cache.

import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkPackage, makeFixtureFetch } from '@necropolis/core';
import type { FetchFn } from '@necropolis/core';
import { makeNodeDeps, nodeFixtureLoader } from './node-deps.js';
import { runHookCheck } from './hook-check.js';
import type { Ctx } from './cli.js';

const CAPTURED_AT = '2026-12-02T10:59:00.560Z';
const clock = { now: () => Date.parse(CAPTURED_AT) };
const root = mkdtempSync(join(tmpdir(), 'necropolis-nd-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A fake network: serves recorded fixtures and counts calls. */
function countingFetch(): { fetch: FetchFn; calls: string[] } {
  const inner = makeFixtureFetch(nodeFixtureLoader);
  const calls: string[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push(url);
      return inner(url, init);
    },
  };
}

describe('makeNodeDeps', () => {
  it('fixture mode never creates or touches the cache directory', async () => {
    const cacheDir = join(root, 'fixture-mode-cache');
    const net = countingFetch();
    const deps = makeNodeDeps({
      env: { NECROPOLIS_FIXTURES: '1', NECROPOLIS_CACHE_DIR: cacheDir },
      cacheDir,
      clock,
      fetch: net.fetch,
    });
    const r = await checkPackage('npm', 'request', undefined, deps);
    expect(r.state).toBe('wreck');
    expect(existsSync(cacheDir)).toBe(false);
    expect(net.calls).toEqual([]); // fixture adapter replaces the injected fetch
  });

  it('fixture mode does not read an existing cache directory either', async () => {
    const cacheDir = join(root, 'populated');
    const live = makeNodeDeps({ env: {}, cacheDir, clock, fetch: countingFetch().fetch });
    await checkPackage('npm', 'request', undefined, live);
    const before = readdirSync(cacheDir).sort();
    expect(before.length).toBeGreaterThan(0);
    const deps = makeNodeDeps({ env: { NECROPOLIS_FIXTURES: '1' }, cacheDir, clock });
    await checkPackage('npm', 'request', undefined, deps);
    expect(readdirSync(cacheDir).sort()).toEqual(before);
  });

  it('live mode answers a repeated URL from the cache without a second fetch', async () => {
    const cacheDir = join(root, 'live-cache');
    const net = countingFetch();
    const first = makeNodeDeps({ env: {}, cacheDir, clock, fetch: net.fetch });
    await checkPackage('npm', 'request', undefined, first);
    const afterFirst = net.calls.length;
    expect(afterFirst).toBeGreaterThan(0);

    // A new deps object proves the answer comes from the files on disk.
    const second = makeNodeDeps({ env: {}, cacheDir, clock, fetch: net.fetch });
    const r = await checkPackage('npm', 'request', undefined, second);
    expect(r.state).toBe('wreck');
    expect(net.calls.length).toBe(afterFirst);
  });

  it('adds a Note when the cache directory is unusable', () => {
    const blocker = join(root, 'a-file');
    writeFileSync(blocker, 'x');
    const deps = makeNodeDeps({ env: {}, cacheDir: join(blocker, 'sub'), clock });
    expect(deps.notes.join(' ')).toContain('cache directory');
  });

  it('a request that exceeds the per-request timeout is aborted', async () => {
    const hang: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const deps = makeNodeDeps({ env: {}, cacheDir: join(root, 'c1'), fetch: hang, requestTimeoutMs: 50 });
    const t0 = Date.now();
    await expect(deps.fetch('https://example.invalid/x')).rejects.toBeDefined();
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('a timed-out request gives state unknown, never a block', async () => {
    const hang: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const deps = makeNodeDeps({ env: {}, cacheDir: join(root, 'c2'), fetch: hang, requestTimeoutMs: 50 });
    const r = await checkPackage('npm', 'request', undefined, deps);
    expect(r.state).toBe('unknown');
  });
});

describe('hook-check deadline (live mode, fake slow fetch)', () => {
  function ctxFor(deps: () => Promise<ReturnType<typeof makeNodeDeps>>) {
    let err = '';
    const ctx: Ctx = {
      args: [],
      json: false,
      deps,
      readStdin: async () =>
        JSON.stringify({ cwd: root, tool_name: 'execute_bash', tool_input: { command: 'npm install request', cwd: null } }),
      out: () => {},
      err: (t) => {
        err += t;
      },
    };
    return { ctx, getErr: () => err };
  }

  it('allows with a no-signal Note when the registry never answers, within the deadline', async () => {
    // Ignores the abort signal on purpose: only the overall deadline can end this.
    const never: FetchFn = () => new Promise(() => {});
    const { ctx, getErr } = ctxFor(async () =>
      makeNodeDeps({ env: {}, cacheDir: join(root, 'c3'), fetch: never, requestTimeoutMs: 60_000 }),
    );
    const t0 = Date.now();
    const code = await runHookCheck(ctx, { deadlineMs: 100 });
    expect(code).toBe(0);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(getErr()).toContain('no signal');
  });

  it('allows when every request times out individually', async () => {
    const hang: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const { ctx } = ctxFor(async () =>
      makeNodeDeps({ env: {}, cacheDir: join(root, 'c4'), fetch: hang, requestTimeoutMs: 50 }),
    );
    expect(await runHookCheck(ctx, { deadlineMs: 5000 })).toBe(0);
  });
});
