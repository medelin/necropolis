// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CoreDeps, FetchFn } from '@necropolis/core';
import { mountApp } from './app';
import { makeSessionCache } from './cache';
import { installDom } from './test-dom';

const ALLOWED_HOSTS = new Set(['pypi.org', 'registry.npmjs.org', 'api.osv.dev']);
const NOW = Date.parse('2026-12-01T00:00:00Z');

function pypiDoc(name: string): string {
  const files = [{ upload_time_iso_8601: '2026-06-01T00:00:00Z' }];
  return JSON.stringify({
    info: { name, version: '1.0.0', classifiers: [], project_urls: null, home_page: null },
    releases: { '1.0.0': files },
    urls: files,
    vulnerabilities: [],
  });
}

interface Stub {
  fetch: FetchFn;
  urls: string[];
  unexpected: string[];
  maxInFlight: () => number;
}

/** Serves synthetic registry JSON; anything unknown throws an error naming the URL. */
function makeStub(opts: { failNames?: Set<string>; failAll?: boolean } = {}): Stub {
  const urls: string[] = [];
  const unexpected: string[] = [];
  let inFlight = 0;
  let max = 0;

  const fetch: FetchFn = async (url, init) => {
    urls.push(url);
    inFlight += 1;
    max = Math.max(max, inFlight);
    try {
      await new Promise((r) => setTimeout(r, 1));
      const u = new URL(url);
      if (!ALLOWED_HOSTS.has(u.hostname)) {
        unexpected.push(url);
        throw new Error(`Unexpected request to ${url}`);
      }
      if (opts.failAll) throw new Error(`Network down: ${url}`);

      if (u.hostname === 'pypi.org') {
        const m = u.pathname.match(/^\/pypi\/([^/]+)(?:\/[^/]+)?\/json$/);
        if (!m) {
          unexpected.push(url);
          throw new Error(`Unexpected request to ${url}`);
        }
        if (opts.failNames?.has(m[1]!)) throw new Error(`Network down: ${url}`);
        return new Response(pypiDoc(m[1]!), { status: 200 });
      }
      if (u.hostname === 'api.osv.dev' && u.pathname === '/v1/querybatch' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { queries: unknown[] };
        return new Response(JSON.stringify({ results: body.queries.map(() => ({})) }), { status: 200 });
      }
      unexpected.push(url);
      throw new Error(`Unexpected request to ${url}`);
    } finally {
      inFlight -= 1;
    }
  };
  return { fetch, urls, unexpected, maxInFlight: () => max };
}

function manifest(count: number): string {
  return Array.from({ length: count }, (_, i) => `pkg-${String(i).padStart(4, '0')}==1.0.0`).join('\n');
}

describe('live mode with a stub fetch', () => {
  let root: HTMLElement;
  let now: number;

  let restoreDom: () => void;

  afterEach(() => restoreDom());

  beforeEach(() => {
    restoreDom = installDom();
    sessionStorage.clear();
    document.body.replaceChildren();
    root = document.createElement('main');
    document.body.appendChild(root);
    now = NOW;
  });

  function mountWith(stub: Stub, cache = makeSessionCache({ now: () => now })) {
    const deps: CoreDeps = { fetch: stub.fetch, clock: { now: () => now }, cache };
    return mountApp(root, { live: () => deps });
  }

  async function scan(app: ReturnType<typeof mountApp>, text: string): Promise<void> {
    root.querySelector<HTMLTextAreaElement>('#manifest-text')!.value = text;
    root.querySelector<HTMLButtonElement>('#scan')!.click();
    await app.whenIdle();
  }

  function rows(): Array<{ name: string; state: string }> {
    return Array.from(root.querySelectorAll('#manifest tbody tr')).map((r) => ({
      name: r.querySelector('th')!.textContent!,
      state: r.querySelectorAll('td')[2]!.textContent!,
    }));
  }

  it('keeps at most 6 requests in flight and audits 150 of 160 packages', async () => {
    const stub = makeStub();
    const app = mountWith(stub);
    await scan(app, manifest(160));

    expect(stub.maxInFlight()).toBeGreaterThan(1);
    expect(stub.maxInFlight()).toBeLessThanOrEqual(6);
    expect(rows()).toHaveLength(150);
    const warnings = Array.from(root.querySelectorAll('#warnings li')).map((li) => li.textContent);
    expect(warnings).toContain('Omitted 10 packages (limit 150)');
    expect(stub.unexpected).toEqual([]);
  }, 60_000);

  it('turns one failing package into unknown and keeps the others', async () => {
    const stub = makeStub({ failNames: new Set(['pkg-0001']) });
    const app = mountWith(stub);
    await scan(app, manifest(4));

    const byName = new Map(rows().map((r) => [r.name, r.state]));
    expect(byName.get('pkg-0001')).toBe('unknown');
    for (const n of ['pkg-0000', 'pkg-0002', 'pkg-0003']) expect(byName.get(n)).toBe('alive');
    expect(root.querySelector('#sample-notice')!.textContent).toBe('');
  });

  it('shows every package as no signal and the sample notice when all requests fail', async () => {
    const stub = makeStub({ failAll: true });
    const app = mountWith(stub);
    await scan(app, manifest(3));

    expect(rows().map((r) => r.state)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(root.querySelector('#sample-notice')!.textContent).toMatch(/ghost fleet sample/);
    for (const cell of root.querySelectorAll('#manifest tbody tr td:nth-child(5)')) {
      expect(cell.textContent).toBe('no signal');
    }
  });

  it('issues no new requests for a second scan within 24 hours', async () => {
    const stub = makeStub();
    const app = mountWith(stub);
    await scan(app, manifest(3));
    const first = stub.urls.length;
    expect(first).toBeGreaterThan(0);

    now += 23 * 60 * 60 * 1000;
    await scan(app, manifest(3));
    expect(stub.urls.length).toBe(first);
    expect(rows()).toHaveLength(3);
  });

  it('requests only the PyPI, npm and OSV.dev hosts', async () => {
    const stub = makeStub();
    const app = mountWith(stub);
    const pkgJson = JSON.stringify({ dependencies: { 'left-pad': '1.3.0' } });
    await scan(app, manifest(2));
    await scan(app, pkgJson);

    expect(stub.urls.length).toBeGreaterThan(0);
    for (const url of stub.urls) expect(ALLOWED_HOSTS.has(new URL(url).hostname), url).toBe(true);
    expect(stub.urls.some((u) => u.includes('github'))).toBe(false);
  });
});
