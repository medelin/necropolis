// SPDX-License-Identifier: AGPL-3.0-only
// Regression: a non-string or unparseable npm `time` value must not make audit() reject.

import { describe, expect, it } from 'vitest';
import { audit } from './audit.js';
import type { CoreDeps, FetchFn } from './sources/types.js';

const NOW = Date.parse('2026-12-02T10:59:00.560Z');
const PACKAGE_JSON = JSON.stringify({ dependencies: { widget: '1.0.0' } });

function depsWithTime(time: Record<string, unknown>): CoreDeps {
  const fetch: FetchFn = async (url) => {
    if (url.startsWith('https://api.osv.dev/')) {
      return new Response(JSON.stringify({ results: [{}] }), { status: 200 });
    }
    if (url.endsWith('/latest')) {
      return new Response(JSON.stringify({ name: 'widget', version: '1.0.0' }), { status: 200 });
    }
    return new Response(
      JSON.stringify({ name: 'widget', 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': {} }, time }),
      { status: 200 },
    );
  };
  const store = new Map<string, string>();
  return {
    fetch,
    clock: { now: () => NOW },
    cache: { get: (k) => store.get(k), set: (k, v) => void store.set(k, v) },
  };
}

describe('npm time map with unusable dates', () => {
  const cases: Array<[string, unknown]> = [
    ['number', 1234],
    ['null', null],
    ['object', { a: 1 }],
    ['unparseable string', 'not a date'],
  ];

  for (const [label, value] of cases) {
    it(`audit completes when the date is a ${label}`, async () => {
      const result = await audit(PACKAGE_JSON, 'package.json', depsWithTime({ '1.0.0': value }));
      expect(result.packages).toHaveLength(1);
      const pkg = result.packages[0]!;
      expect(['unknown', 'adrift', 'wreck']).toContain(pkg.state);
      expect(pkg.state).not.toBe('alive');
      expect(pkg.evidence.length).toBeGreaterThan(0);
      expect(pkg.evidence.some((e) => e.fact.includes('published'))).toBe(false);
    });
  }

  it('keeps a valid date byte-identical', async () => {
    const result = await audit(PACKAGE_JSON, 'package.json', depsWithTime({ '1.0.0': '2026-06-01T00:00:00Z' }));
    const pkg = result.packages[0]!;
    expect(pkg.state).toBe('alive');
    expect(pkg.evidence.some((e) => e.fact.includes('published 2026-06-01T00:00:00Z'))).toBe(true);
  });
});
