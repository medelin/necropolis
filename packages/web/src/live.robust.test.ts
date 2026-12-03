// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node
// Live-mode robustness through the UI: HTTP errors, OSV outage, corrupt sessionStorage.
// Validates: Requirements 7.1, 7.2 (live mode degrades to unknown, never throws)

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CoreDeps, FetchFn } from '@necropolis/core';
import { mountApp } from './app';
import { makeSessionCache } from './cache';
import { installDom } from './test-dom';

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

type Hostname = 'pypi.org' | 'registry.npmjs.org' | 'api.osv.dev';

/** Serves synthetic registry JSON; `broken` replaces the answer of one host. */
function makeFetch(
  broken: Partial<Record<Hostname, () => Response | Promise<Response>>> = {},
): { fetch: FetchFn; urls: string[] } {
  const urls: string[] = [];
  const fetch: FetchFn = async (url, init) => {
    urls.push(url);
    const u = new URL(url);
    const override = broken[u.hostname as Hostname];
    if (override) return override();
    if (u.hostname === 'pypi.org') {
      const name = u.pathname.split('/')[2]!;
      return new Response(pypiDoc(name));
    }
    if (u.hostname === 'registry.npmjs.org') {
      const parts = u.pathname.split('/').filter(Boolean);
      const isLatest = parts[parts.length - 1] === 'latest';
      const name = isLatest ? parts.slice(0, -1).join('/') : parts.join('/');
      return new Response(
        isLatest
          ? JSON.stringify({ name, version: '1.0.0' })
          : JSON.stringify({ name, 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': {} }, time: { '1.0.0': '2026-06-01T00:00:00Z' } }),
      );
    }
    const body = JSON.parse(String(init?.body)) as { queries: unknown[] };
    return new Response(JSON.stringify({ results: body.queries.map(() => ({})) }));
  };
  return { fetch, urls };
}

describe('live mode robustness', () => {
  let root: HTMLElement;
  let restoreDom: () => void;

  beforeEach(() => {
    restoreDom = installDom();
    sessionStorage.clear();
    document.body.replaceChildren();
    root = document.createElement('main');
    document.body.appendChild(root);
  });
  afterEach(() => restoreDom());

  function mountWith(fetch: FetchFn) {
    const deps: CoreDeps = { fetch, clock: { now: () => NOW }, cache: makeSessionCache({ now: () => NOW }) };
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

  const REQUIREMENTS = 'alpha==1.0.0\nbeta==1.0.0\ngamma==1.0.0';

  for (const status of [429, 500]) {
    it(`HTTP ${status} from the registry makes every package unknown and shows the sample notice`, async () => {
      const { fetch } = makeFetch({ 'pypi.org': () => new Response('', { status }) });
      const app = mountWith(fetch);
      await scan(app, REQUIREMENTS);
      expect(rows().map((r) => r.state)).toEqual(['unknown', 'unknown', 'unknown']);
      for (const cell of root.querySelectorAll('#manifest tbody tr td:nth-child(5)')) {
        expect(cell.textContent).toBe('no signal');
      }
    });
  }

  it('a registry answering HTML keeps the table complete', async () => {
    const { fetch } = makeFetch({ 'pypi.org': () => new Response('<html></html>') });
    const app = mountWith(fetch);
    await scan(app, REQUIREMENTS);
    expect(rows()).toHaveLength(3);
    expect(rows().every((r) => r.state === 'unknown')).toBe(true);
  });

  it('an npm outage does not affect the PyPI rows of an earlier scan', async () => {
    const { fetch } = makeFetch({ 'registry.npmjs.org': () => new Response('', { status: 429 }) });
    const app = mountWith(fetch);
    await scan(app, REQUIREMENTS);
    expect(rows().map((r) => r.state)).toEqual(['alive', 'alive', 'alive']);
    await scan(app, JSON.stringify({ dependencies: { 'left-pad': '1.3.0' } }));
    expect(rows().map((r) => r.state)).toEqual(['unknown']);
  });

  for (const [label, answer] of [
    ['HTTP 500', () => new Response('', { status: 500 })],
    ['a network rejection', () => Promise.reject(new TypeError('offline'))],
    ['non-JSON', () => new Response('nope')],
  ] as const) {
    it(`an OSV outage (${label}) leaves registry states untouched`, async () => {
      const { fetch } = makeFetch({ 'api.osv.dev': answer });
      const app = mountWith(fetch);
      await scan(app, REQUIREMENTS);
      expect(rows().map((r) => r.state)).toEqual(['alive', 'alive', 'alive']);
    });
  }

  for (const garbage of ['{not json', 'null', '[]', '{"body":1}', '{"body":"x","storedAt":"now","ttlMs":1}']) {
    it(`corrupt sessionStorage entry ${garbage} is ignored and replaced`, async () => {
      const { fetch, urls } = makeFetch();
      sessionStorage.setItem('https://pypi.org/pypi/alpha/json', garbage);
      sessionStorage.setItem('https://pypi.org/pypi/alpha/1.0.0/json', garbage);
      const app = mountWith(fetch);
      await scan(app, REQUIREMENTS);
      expect(rows().map((r) => r.state)).toEqual(['alive', 'alive', 'alive']);
      expect(urls.some((u) => u === 'https://pypi.org/pypi/alpha/json')).toBe(true);
      const stored = JSON.parse(sessionStorage.getItem('https://pypi.org/pypi/alpha/json')!) as { body: string };
      expect(typeof stored.body).toBe('string');
    });
  }

  it('an entry whose body is corrupt inside a valid envelope is refetched', async () => {
    const { fetch, urls } = makeFetch();
    const envelope = JSON.stringify({ body: '{broken', storedAt: NOW, ttlMs: 86_400_000 });
    sessionStorage.setItem('https://pypi.org/pypi/alpha/json', envelope);
    const app = mountWith(fetch);
    await scan(app, 'alpha==1.0.0');
    expect(rows().map((r) => r.state)).toEqual(['alive']);
    expect(urls).toContain('https://pypi.org/pypi/alpha/json');
  });
});
