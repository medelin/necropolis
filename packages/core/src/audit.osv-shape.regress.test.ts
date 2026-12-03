// SPDX-License-Identifier: AGPL-3.0-only
// Regression: an OSV querybatch body that is not an object with a results array
// must be handled like any other OSV failure.

import { describe, expect, it } from 'vitest';
import { audit } from './audit.js';
import { fetchOsvDataDetailed } from './sources/osv.js';
import type { CoreDeps, FetchFn } from './sources/types.js';

const NOW = Date.parse('2026-12-02T10:59:00.560Z');
const PACKAGE_JSON = JSON.stringify({ dependencies: { widget: '1.0.0' } });

function makeDeps(osvBody: string): { deps: CoreDeps; store: Map<string, string> } {
  const fetch: FetchFn = async (url) => {
    if (url.startsWith('https://api.osv.dev/')) return new Response(osvBody, { status: 200 });
    if (url.endsWith('/latest')) {
      return new Response(JSON.stringify({ name: 'widget', version: '1.0.0' }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        name: 'widget',
        'dist-tags': { latest: '1.0.0' },
        versions: { '1.0.0': {} },
        time: { '1.0.0': '2026-06-01T00:00:00Z' },
      }),
      { status: 200 },
    );
  };
  const store = new Map<string, string>();
  return {
    store,
    deps: { fetch, clock: { now: () => NOW }, cache: { get: (k) => store.get(k), set: (k, v) => void store.set(k, v) } },
  };
}

const BODIES = ['null', '42', '"text"', 'true', '[]', '{}', '{"results":null}', '{"results":{}}'];

describe('OSV querybatch with an unexpected body', () => {
  for (const body of BODIES) {
    it(`audit completes for body ${body}`, async () => {
      const { deps } = makeDeps(body);
      const result = await audit(PACKAGE_JSON, 'package.json', deps);
      expect(result.packages).toHaveLength(1);
      expect(result.packages[0]!.contaminated).toBe(false);
    });

    it(`fetchOsvDataDetailed reports evidence and no advisories for body ${body}`, async () => {
      const { deps, store } = makeDeps(body);
      const entry = { name: 'widget', ecosystem: 'npm' as const, pinnedVersion: '1.0.0' };
      const res = await fetchOsvDataDetailed([entry], deps);
      expect(res.evidence.length).toBeGreaterThan(0);
      expect([...res.advisories.values()].flat()).toEqual([]);
      expect(res.unknownStatus.size).toBe(1);
      expect(store.size).toBe(0);
    });
  }

  it('ignores a cached body of the wrong shape and refetches', async () => {
    const { deps, store } = makeDeps(JSON.stringify({ results: [{ vulns: [{ id: 'GHSA-1' }] }] }));
    const entry = { name: 'widget', ecosystem: 'npm' as const, pinnedVersion: '1.0.0' };
    const first = await fetchOsvDataDetailed([entry], deps);
    for (const k of store.keys()) store.set(k, 'null');
    const second = await fetchOsvDataDetailed([entry], deps);
    expect([...second.advisories.values()]).toEqual([...first.advisories.values()]);
  });
});
