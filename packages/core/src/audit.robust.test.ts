// SPDX-License-Identifier: AGPL-3.0-only
// Live-mode robustness: failing, hostile and oversized registry/OSV answers.
// Validates: Requirements 7.1, 7.2, 7.3, 7.8 (audit never throws, unknown carries evidence)

import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { audit, type AuditResult } from './audit.js';
import type { Cache, Clock, CoreDeps, FetchFn } from './sources/types.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** `capturedAt` stamp of the recorded fixtures. */
const CAPTURED_AT = '2026-12-02T10:59:00.560Z';

const REQUIREMENTS = 'flask==2.3.3\ncertifi==2023.11.17\n';
const PACKAGE_JSON = JSON.stringify({ dependencies: { 'left-pad': '1.3.0', lodash: '4.17.21' } });

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function fixtureText(rel: string): string | undefined {
  const path = join(repoRoot, 'fixtures', rel);
  return existsSync(path) ? readFileSync(path, 'utf-8') : undefined;
}

/** Synthetic but well-formed docs for names that have no recorded fixture. */
function syntheticPypi(name: string): string {
  const files = [{ upload_time_iso_8601: '2026-06-01T00:00:00Z' }];
  return JSON.stringify({
    info: { name, version: '1.0.0', classifiers: [], project_urls: null, home_page: null },
    releases: { '1.0.0': files },
    urls: files,
    vulnerabilities: [],
  });
}
function syntheticNpm(name: string, full: boolean): string {
  return full
    ? JSON.stringify({ name, 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': {} }, time: { '1.0.0': '2026-06-01T00:00:00Z' } })
    : JSON.stringify({ name, version: '1.0.0' });
}

/** Answer a registry URL from the recorded fixtures, falling back to synthetic docs. */
function recorded(url: string): Response {
  const u = new URL(url);
  const parts = u.pathname.split('/').filter(Boolean);
  if (u.hostname === 'pypi.org') {
    const [, name, version] = parts; // pypi, <name>, [<version>], json
    const rel = version === 'json' || version === undefined ? `pypi/${name}.json` : `pypi/${name}-${version}.json`;
    return new Response(fixtureText(rel) ?? syntheticPypi(name ?? 'x'), { status: 200 });
  }
  const isLatest = parts[parts.length - 1] === 'latest';
  const name = isLatest ? parts.slice(0, -1).join('/') : parts.join('/');
  const rel = `npm/${name}-${isLatest ? 'latest' : 'full'}.json`;
  return new Response(fixtureText(rel) ?? syntheticNpm(name, !isLatest), { status: 200 });
}

type Host = 'pypi.org' | 'registry.npmjs.org' | 'api.osv.dev';
type Responder = (url: string, init?: RequestInit) => Response | Promise<Response>;

interface Harness {
  deps: CoreDeps;
  urls: string[];
  store: Map<string, string>;
  setNow(ms: number): void;
}

function makeHarness(overrides: Partial<Record<Host, Responder>> = {}, cacheOverride?: Cache): Harness {
  let now = Date.parse(CAPTURED_AT);
  const urls: string[] = [];
  const store = new Map<string, string>();
  const fetch: FetchFn = async (url, init) => {
    urls.push(url);
    const host = new URL(url).hostname as Host;
    const override = overrides[host];
    if (override) return override(url, init);
    if (host === 'api.osv.dev') {
      const body = JSON.parse(String(init?.body)) as { queries: unknown[] };
      return new Response(JSON.stringify({ results: body.queries.map(() => ({})) }), { status: 200 });
    }
    return recorded(url);
  };
  const clock: Clock = { now: () => now };
  const cache: Cache = cacheOverride ?? {
    get: (k) => store.get(k),
    set: (k, v) => void store.set(k, v),
  };
  return { deps: { fetch, clock, cache }, urls, store, setNow: (ms) => void (now = ms) };
}

/** The properties that must hold for every audit, whatever the registries do. */
function expectInvariants(result: AuditResult, expectedCount: number): void {
  const s = result.summary;
  expect(result.packages).toHaveLength(expectedCount);
  expect(s.alive + s.adrift + s.wreck + s.unknown).toBe(expectedCount);
  expect(s.contaminated).toBe(result.packages.filter((p) => p.contaminated).length);
  for (const state of ['alive', 'adrift', 'wreck', 'unknown'] as const) {
    expect(s[state]).toBe(result.packages.filter((p) => p.state === state).length);
  }
  for (const pkg of result.packages) {
    if (pkg.state !== 'unknown') continue;
    expect(pkg.evidence.length, `${pkg.entry.name} is unknown without evidence`).toBeGreaterThan(0);
    for (const item of pkg.evidence) {
      expect(item.fact.length).toBeGreaterThan(0);
      expect(item.source_url).toMatch(/^https:\/\//);
      expect(Number.isNaN(Date.parse(item.observed_at))).toBe(false);
    }
  }
}

function states(result: AuditResult): Record<string, string> {
  return Object.fromEntries(result.packages.map((p) => [`${p.entry.ecosystem}:${p.entry.name}`, p.state]));
}

async function auditBoth(deps: CoreDeps): Promise<{ py: AuditResult; npm: AuditResult }> {
  const py = await audit(REQUIREMENTS, 'requirements.txt', deps);
  const npm = await audit(PACKAGE_JSON, 'package.json', deps);
  return { py, npm };
}

afterEach(() => vi.restoreAllMocks());

// ---------------------------------------------------------------------------
// One registry misbehaves while the others answer
// ---------------------------------------------------------------------------

const BROKEN_ANSWERS: Array<{ label: string; respond: Responder; factMatches?: RegExp }> = [
  { label: 'HTTP 429', respond: () => new Response('slow down', { status: 429 }), factMatches: /429/ },
  { label: 'HTTP 500', respond: () => new Response('boom', { status: 500 }), factMatches: /500/ },
  { label: 'network rejection', respond: () => Promise.reject(new TypeError('socket hang up')), factMatches: /socket hang up/ },
  { label: 'HTML instead of JSON', respond: () => new Response('<html>blocked</html>', { status: 200 }), factMatches: /JSON/ },
  { label: 'empty body', respond: () => new Response('', { status: 200 }), factMatches: /JSON/ },
  { label: 'truncated JSON', respond: () => new Response('{"info":{"vers', { status: 200 }), factMatches: /JSON/ },
];

describe('one registry misbehaves while the others answer', () => {
  for (const host of ['pypi.org', 'registry.npmjs.org'] as const) {
    for (const { label, respond, factMatches } of BROKEN_ANSWERS) {
      it(`${host} answers ${label}: only its packages become unknown, with evidence`, async () => {
        const h = makeHarness({ [host]: respond });
        const { py, npm } = await auditBoth(h.deps);
        expectInvariants(py, 2);
        expectInvariants(npm, 2);

        const broken = host === 'pypi.org' ? py : npm;
        const healthy = host === 'pypi.org' ? npm : py;
        for (const pkg of broken.packages) {
          expect(pkg.state).toBe('unknown');
          expect(pkg.evidence.some((e) => factMatches!.test(e.fact)), pkg.entry.name).toBe(true);
          expect(pkg.evidence.some((e) => e.source_url.includes(host))).toBe(true);
        }
        for (const pkg of healthy.packages) expect(pkg.state).not.toBe('unknown');
        expect(broken.summary.unknown).toBe(2);
        expect(healthy.summary.unknown).toBe(0);
      });
    }
  }

  it('a 429 on one npm package does not change the state of its sibling', async () => {
    const h = makeHarness({
      'registry.npmjs.org': (url) =>
        url.includes('/lodash') ? new Response('', { status: 429 }) : recorded(url),
    });
    const baseline = await audit(PACKAGE_JSON, 'package.json', makeHarness().deps);
    const result = await audit(PACKAGE_JSON, 'package.json', h.deps);
    expectInvariants(result, 2);
    expect(states(result)['npm:lodash']).toBe('unknown');
    expect(states(result)['npm:left-pad']).toBe(states(baseline)['npm:left-pad']);
  });

  it('a failed response is not written to the cache', async () => {
    const h = makeHarness({ 'pypi.org': () => new Response('', { status: 500 }) });
    await audit(REQUIREMENTS, 'requirements.txt', h.deps);
    expect([...h.store.keys()].filter((k) => k.includes('pypi.org'))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// JSON of the wrong shape
// ---------------------------------------------------------------------------

const NOT_A_DOCUMENT = ['null', '[]', '{}', '"text"', '42', 'true'];
const PYPI_BAD_SHAPES = [
  ...NOT_A_DOCUMENT,
  '{"info":null}',
  '{"info":[]}',
  '{"info":{}}',
  '{"info":{"version":""}}',
  '{"info":{"version":"1.0.0"},"releases":null,"urls":null}',
];
const NPM_BAD_SHAPES = [...NOT_A_DOCUMENT, '{"version":""}', '{"name":"x"}', '{"version":null}'];

describe('JSON of the wrong shape', () => {
  for (const body of PYPI_BAD_SHAPES) {
    it(`PyPI body ${body} never throws and lands in a counted state`, async () => {
      const h = makeHarness({ 'pypi.org': () => new Response(body, { status: 200 }) });
      const result = await audit(REQUIREMENTS, 'requirements.txt', h.deps);
      expectInvariants(result, 2);
    });
  }
  for (const body of NOT_A_DOCUMENT.concat('{"info":null}', '{"info":{}}', '{"info":{"version":""}}')) {
    it(`PyPI body ${body} without a usable info.version is unknown`, async () => {
      const h = makeHarness({ 'pypi.org': () => new Response(body, { status: 200 }) });
      const result = await audit(REQUIREMENTS, 'requirements.txt', h.deps);
      expect(result.summary.unknown).toBe(2);
    });
  }
  for (const body of NPM_BAD_SHAPES) {
    it(`npm body ${body} never throws and is unknown with evidence`, async () => {
      const h = makeHarness({ 'registry.npmjs.org': () => new Response(body, { status: 200 }) });
      const result = await audit(PACKAGE_JSON, 'package.json', h.deps);
      expectInvariants(result, 2);
      expect(result.summary.unknown).toBe(2);
    });
  }

  const WRONG_TYPES: Array<[string, string, (doc: any) => void]> = [
    ['pypi', 'info.version is a number', (d) => (d.info.version = 123)],
    ['pypi', 'info.classifiers is an object', (d) => (d.info.classifiers = { a: 1 })],
    ['pypi', 'info.classifiers is null', (d) => (d.info.classifiers = null)],
    ['pypi', 'releases is an array', (d) => (d.releases = [])],
    ['pypi', 'urls is an object', (d) => (d.urls = { a: 1 })],
    ['pypi', 'urls holds nulls', (d) => (d.urls = [null, 1, 'x'])],
    ['pypi', 'upload_time is a number', (d) => (d.urls = [{ upload_time_iso_8601: 5 }])],
    ['pypi', 'project_urls holds numbers', (d) => (d.info.project_urls = { Repository: 5 })],
    ['pypi', 'vulnerabilities is a string', (d) => (d.vulnerabilities = 'none')],
    ['pypi', 'vulnerabilities holds nulls', (d) => (d.vulnerabilities = [null, 7])],
  ];
  for (const [eco, label, mutate] of WRONG_TYPES) {
    it(`${eco} field with the wrong type (${label}) does not make audit throw`, async () => {
      const h = makeHarness({
        'pypi.org': (url) => {
          const doc = JSON.parse(syntheticPypi('flask'));
          mutate(doc);
          return new Response(JSON.stringify(doc), { status: 200 });
        },
      });
      const result = await audit(REQUIREMENTS, 'requirements.txt', h.deps);
      expectInvariants(result, 2);
    });
  }

  const NPM_WRONG_TYPES: Array<[string, (latest: any, full: any) => void]> = [
    ['version is a number', (l) => (l.version = 7)],
    ['deprecated is a boolean', (l) => (l.deprecated = true)],
    ['repository is a number', (l, f) => ((l.repository = 5), (f.repository = 5))],
    ['time is an array', (_l, f) => (f.time = [])],
    ['versions is null', (_l, f) => (f.versions = null)],
    ['dist-tags is a string', (_l, f) => (f['dist-tags'] = 'latest')],
  ];
  for (const [label, mutate] of NPM_WRONG_TYPES) {
    it(`npm field with the wrong type (${label}) does not make audit throw`, async () => {
      const h = makeHarness({
        'registry.npmjs.org': (url) => {
          const latest = JSON.parse(syntheticNpm('left-pad', false));
          const full = JSON.parse(syntheticNpm('left-pad', true));
          mutate(latest, full);
          const isLatest = url.endsWith('/latest');
          return new Response(JSON.stringify(isLatest ? latest : full), { status: 200 });
        },
      });
      const result = await audit(PACKAGE_JSON, 'package.json', h.deps);
      expectInvariants(result, 2);
    });
  }
});

// ---------------------------------------------------------------------------
// Very large bodies
// ---------------------------------------------------------------------------

describe('very large response bodies', () => {
  const MB = 1024 * 1024;

  it('an 8 MB valid PyPI document is accepted', async () => {
    const doc = JSON.parse(fixtureText('pypi/flask.json')!);
    doc.padding = 'x'.repeat(8 * MB);
    const big = JSON.stringify(doc);
    const h = makeHarness({ 'pypi.org': (url) => (url.endsWith('/flask/json') ? new Response(big) : recorded(url)) });
    const result = await audit('flask==2.3.3\n', 'requirements.txt', h.deps);
    expectInvariants(result, 1);
    expect(result.packages[0]!.state).not.toBe('unknown');
  });

  it('an 8 MB body that is not JSON becomes unknown with evidence', async () => {
    const h = makeHarness({ 'registry.npmjs.org': () => new Response('a'.repeat(8 * MB)) });
    const result = await audit(PACKAGE_JSON, 'package.json', h.deps);
    expectInvariants(result, 2);
    expect(result.summary.unknown).toBe(2);
    for (const pkg of result.packages) {
      // The evidence must not embed the oversized body.
      for (const e of pkg.evidence) expect(e.fact.length).toBeLessThan(2000);
    }
  });

  it('a deeply nested JSON body does not make audit throw', async () => {
    const deep = '['.repeat(100_000) + ']'.repeat(100_000);
    const h = makeHarness({ 'registry.npmjs.org': () => new Response(deep) });
    const result = await audit(PACKAGE_JSON, 'package.json', h.deps);
    expectInvariants(result, 2);
  });
});

// ---------------------------------------------------------------------------
// A registry that never answers
// ---------------------------------------------------------------------------

describe('a registry that never answers', () => {
  it('times out after 10 s on the injected clock and turns its packages unknown', async () => {
    const controllers: AbortController[] = [];
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const c = new AbortController();
      controllers.push(c);
      return c.signal;
    });

    let hung = 0;
    const h = makeHarness({
      'pypi.org': (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          hung += 1;
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        }),
    });
    const start = Date.parse(CAPTURED_AT);

    const pending = audit(REQUIREMENTS + 'requests\n', 'requirements.txt', h.deps);
    await vi.waitFor(() => expect(hung).toBeGreaterThan(0));
    // Every request carried a timeout signal of 10 s.
    expect(timeoutSpy).toHaveBeenCalled();
    for (const call of timeoutSpy.mock.calls) expect(call[0]).toBe(10_000);

    h.setNow(start + 10_000);
    for (const c of controllers) c.abort(new DOMException('The operation timed out', 'TimeoutError'));
    const result = await pending;

    expectInvariants(result, 3);
    expect(result.summary.unknown).toBe(3);
    const stamp = new Date(start + 10_000).toISOString();
    for (const pkg of result.packages) {
      expect(pkg.evidence.some((e) => /timed out/i.test(e.fact) && e.observed_at === stamp)).toBe(true);
    }
  });

  it('other registries still complete while one hangs', async () => {
    const controllers: AbortController[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const c = new AbortController();
      controllers.push(c);
      return c.signal;
    });
    let hung = 0;
    const h = makeHarness({
      'registry.npmjs.org': (_u, init) =>
        new Promise<Response>((_res, rej) => {
          hung += 1;
          init!.signal!.addEventListener('abort', () => rej(init!.signal!.reason));
        }),
    });
    const pending = audit(REQUIREMENTS, 'requirements.txt', h.deps);
    // PyPI-only manifest never touches the hanging registry.
    const result = await pending;
    expect(hung).toBe(0);
    expect(result.summary.unknown).toBe(0);
    expectInvariants(result, 2);
  });
});

// ---------------------------------------------------------------------------
// 150-package limit
// ---------------------------------------------------------------------------

function requirementsOf(count: number): string {
  return Array.from({ length: count }, (_, i) => `pkg-${String(i).padStart(4, '0')}==1.0.0`).join('\n');
}
function packageJsonOf(count: number): string {
  const dependencies: Record<string, string> = {};
  for (let i = 0; i < count; i++) dependencies[`pkg-${String(i).padStart(4, '0')}`] = '1.0.0';
  return JSON.stringify({ dependencies });
}

describe('the 150-package limit', () => {
  it('150 requirements are all audited with no omission warning', async () => {
    const h = makeHarness();
    const result = await audit(requirementsOf(150), 'requirements.txt', h.deps);
    expectInvariants(result, 150);
    expect(result.warnings.filter((w) => /Omitted/.test(w))).toEqual([]);
  }, 30_000);

  it('151 requirements audit the first 150 and warn about the omitted one', async () => {
    const h = makeHarness();
    const result = await audit(requirementsOf(151), 'requirements.txt', h.deps);
    expectInvariants(result, 150);
    expect(result.warnings).toContain('Omitted 1 packages (limit 150)');
    expect(result.packages[149]!.entry.name).toBe('pkg-0149');
    expect(h.urls.some((u) => u.includes('pkg-0150'))).toBe(false);
  }, 30_000);

  it('151 package.json dependencies behave the same', async () => {
    const h = makeHarness();
    const result = await audit(packageJsonOf(151), 'package.json', h.deps);
    expectInvariants(result, 150);
    expect(result.warnings).toContain('Omitted 1 packages (limit 150)');
  }, 30_000);

  it('a failing registry over a full 150-package manifest keeps the counts consistent', async () => {
    const h = makeHarness({ 'pypi.org': () => new Response('', { status: 429 }) });
    const result = await audit(requirementsOf(150), 'requirements.txt', h.deps);
    expectInvariants(result, 150);
    expect(result.summary.unknown).toBe(150);
  }, 30_000);

  it('never has more than 6 requests in flight', async () => {
    let active = 0;
    let peak = 0;
    const h = makeHarness({
      'pypi.org': async (url) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 0));
        active -= 1;
        return recorded(url);
      },
    });
    await audit(requirementsOf(60), 'requirements.txt', h.deps);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Odd package names in URLs
// ---------------------------------------------------------------------------

/** Names the package.json parser accepts verbatim (requirements.txt rejects them). */
const ODD_NPM_NAMES = [
  '@scope/pkg',
  '@sc%6fpe/pkg',
  '..',
  '../x',
  '@scope/..',
  '%2e%2e',
  '.',
  'a/b',
  'a%2fb',
  'a%20b',
  'a b',
  'a?x=1',
  'a#frag',
  'a\\b',
  'é',
];

const PATH_SAFE_NAMES = ODD_NPM_NAMES.filter(
  (n) => !['..', '../x', '@scope/..', '%2e%2e', '.', 'a?x=1', 'a#frag'].includes(n)
);

function hasDotSegment(url: string): boolean {
  const path = url.replace(/^https:\/\/[^/]+/, '').split(/[?#]/)[0]!;
  return path.split('/').some((seg) => {
    let decoded = seg;
    try { decoded = decodeURIComponent(seg); } catch { /* keep raw */ }
    return decoded === '.' || decoded === '..';
  });
}

describe('odd package names in registry URLs', () => {
  for (const name of ODD_NPM_NAMES) {
    describe(JSON.stringify(name), () => {
      it('never makes audit throw and keeps the counts consistent', async () => {
        const h = makeHarness();
        const result = await audit(JSON.stringify({ dependencies: { [name]: '1.0.0' } }), 'package.json', h.deps);
        expectInvariants(result, 1);
      });

      it('sends every request to the three allowed hosts only', async () => {
        const h = makeHarness();
        await audit(JSON.stringify({ dependencies: { [name]: '1.0.0' } }), 'package.json', h.deps);
        for (const url of h.urls) {
          expect(['registry.npmjs.org', 'api.osv.dev'], url).toContain(new URL(url).hostname);
        }
      });
    });
  }

  for (const name of PATH_SAFE_NAMES) {
    it(`${JSON.stringify(name)}: puts the name in the path only: no query, no fragment, no dot segments`, async () => {
      const h = makeHarness();
      await audit(JSON.stringify({ dependencies: { [name]: '1.0.0' } }), 'package.json', h.deps);
      for (const url of h.urls.filter((u) => u.includes('registry.npmjs.org'))) {
        const parsed = new URL(url);
        expect(parsed.search, url).toBe('');
        expect(parsed.hash, url).toBe('');
        expect(hasDotSegment(url), url).toBe(false);
      }
    });
  }

  it('requests a scoped name under its own path', async () => {
    const h = makeHarness();
    await audit(JSON.stringify({ dependencies: { '@scope/pkg': '1.0.0' } }), 'package.json', h.deps);
    expect(h.urls).toContain('https://registry.npmjs.org/@scope/pkg/latest');
  });

  it('requirements.txt lines with odd names are skipped with a warning, never requested', async () => {
    const h = makeHarness();
    const text = ['../x==1.0.0', 'a/b==1.0.0', 'a%2fb==1.0.0', 'a b==1.0.0', '@scope/pkg==1.0.0', 'flask==2.3.3'].join('\n');
    const result = await audit(text, 'requirements.txt', h.deps);
    expectInvariants(result, 1);
    expect(result.warnings).toHaveLength(5);
    expect(h.urls.filter((u) => u.includes('pypi.org')).every((u) => u.includes('/pypi/flask/'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Duplicate names
// ---------------------------------------------------------------------------

describe('duplicate package names', () => {
  it('repeated requirements lines keep the counts consistent', async () => {
    const h = makeHarness();
    const text = 'flask==2.3.3\nflask==2.3.3\nFlask==2.3.3\nflask==1.0\ncertifi==2023.11.17\n';
    const parsedCount = 5;
    const result = await audit(text, 'requirements.txt', h.deps);
    expect(result.packages.length).toBeGreaterThan(0);
    expect(result.packages.length).toBeLessThanOrEqual(parsedCount);
    expectInvariants(result, result.packages.length);
  });

  it('identical duplicates receive identical states', async () => {
    const h = makeHarness();
    const result = await audit('flask==2.3.3\nflask==2.3.3\n', 'requirements.txt', h.deps);
    expectInvariants(result, result.packages.length);
    expect(new Set(result.packages.map((p) => p.state)).size).toBe(1);
  });

  it('duplicates of a package whose registry fails are all unknown with evidence', async () => {
    const h = makeHarness({ 'pypi.org': () => new Response('', { status: 500 }) });
    const result = await audit('flask==2.3.3\nflask==2.3.3\nflask==2.3.3\n', 'requirements.txt', h.deps);
    expectInvariants(result, result.packages.length);
    expect(result.summary.unknown).toBe(result.packages.length);
  });

  it('a dependency listed in both dependencies and devDependencies keeps the counts consistent', async () => {
    const h = makeHarness();
    const text = JSON.stringify({ dependencies: { lodash: '4.17.21' }, devDependencies: { lodash: '4.17.21' } });
    const result = await audit(text, 'package.json', h.deps);
    expectInvariants(result, result.packages.length);
    expect(result.packages.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// OSV batch failure while registries succeed
// ---------------------------------------------------------------------------

const OSV_FAILURES: Array<{ label: string; respond: Responder }> = [
  { label: 'HTTP 429', respond: () => new Response('', { status: 429 }) },
  { label: 'HTTP 500', respond: () => new Response('', { status: 500 }) },
  { label: 'network rejection', respond: () => Promise.reject(new TypeError('osv unreachable')) },
  { label: 'non-JSON body', respond: () => new Response('<html></html>') },
  { label: 'body "[]"', respond: () => new Response('[]') },
  { label: 'body "{}"', respond: () => new Response('{}') },
  { label: 'results is a string', respond: () => new Response('{"results":"x"}') },
  { label: 'results holds nulls', respond: () => new Response('{"results":[null,null]}') },
];

describe('OSV batch failure while registries succeed', () => {
  for (const { label, respond } of OSV_FAILURES) {
    it(`OSV answers ${label}: registry states survive and contamination comes from the registry only`, async () => {
      const baseline = await auditBoth(makeHarness().deps);
      const h = makeHarness({ 'api.osv.dev': respond });
      const { py, npm } = await auditBoth(h.deps);
      expectInvariants(py, 2);
      expectInvariants(npm, 2);
      expect(states(py)).toEqual(states(baseline.py));
      expect(states(npm)).toEqual(states(baseline.npm));
      // Contamination can only come from the registry's own advisory list now.
      expect(py.summary.contaminated).toBe(baseline.py.summary.contaminated);
      expect(npm.summary.contaminated).toBe(baseline.npm.summary.contaminated);
    });
  }

  it('an OSV outage is recorded as evidence on every pinned package', async () => {
    const h = makeHarness({ 'api.osv.dev': () => new Response('', { status: 500 }) });
    const result = await audit(REQUIREMENTS, 'requirements.txt', h.deps);
    for (const pkg of result.packages) {
      expect(pkg.evidence.some((e) => /OSV querybatch returned HTTP 500/.test(e.fact)), pkg.entry.name).toBe(true);
      expect(pkg.evidence.every((e) => e.source_url.startsWith('https://'))).toBe(true);
    }
  });

  it('an OSV outage plus a registry outage still counts every package', async () => {
    const h = makeHarness({
      'api.osv.dev': () => new Response('', { status: 500 }),
      'pypi.org': () => new Response('', { status: 500 }),
    });
    const result = await audit(REQUIREMENTS, 'requirements.txt', h.deps);
    expectInvariants(result, 2);
    expect(result.summary.unknown).toBe(2);
  });

  it('a failed OSV answer is not cached', async () => {
    const h = makeHarness({ 'api.osv.dev': () => new Response('', { status: 500 }) });
    await audit(REQUIREMENTS, 'requirements.txt', h.deps);
    expect([...h.store.keys()].filter((k) => k.includes('osv.dev'))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Corrupt cache entries
// ---------------------------------------------------------------------------

describe('corrupt cache entries', () => {
  function corruptCache(value: string): { cache: Cache; sets: Map<string, string> } {
    const sets = new Map<string, string>();
    return { cache: { get: () => value, set: (k, v) => void sets.set(k, v) }, sets };
  }

  for (const garbage of ['{not json', '', '<html>', '\u0000\u0001', '{"info":']) {
    it(`unparseable cache value ${JSON.stringify(garbage)} falls back to the network`, async () => {
      const baseline = await auditBoth(makeHarness().deps);
      const { cache, sets } = corruptCache(garbage);
      const h = makeHarness({}, cache);
      const { py, npm } = await auditBoth(h.deps);
      expect(states(py)).toEqual(states(baseline.py));
      expect(states(npm)).toEqual(states(baseline.npm));
      expectInvariants(py, 2);
      expectInvariants(npm, 2);
      expect(h.urls.length).toBeGreaterThan(0);
      // The fresh answers replace the corrupt entries with parseable ones.
      expect(sets.size).toBeGreaterThan(0);
      for (const body of sets.values()) expect(() => JSON.parse(body)).not.toThrow();
    });
  }

  for (const shaped of ['null', '[]', '{}', '"text"', '42']) {
    it(`parseable but wrong-shaped cache value ${shaped} never makes audit throw`, async () => {
      const { cache } = corruptCache(shaped);
      const h = makeHarness({}, cache);
      const { py, npm } = await auditBoth(h.deps);
      expectInvariants(py, 2);
      expectInvariants(npm, 2);
    });
  }

  it('a corrupt entry for one URL does not affect packages with valid entries', async () => {
    const warm = makeHarness();
    const first = await audit(PACKAGE_JSON, 'package.json', warm.deps);
    warm.store.set('https://registry.npmjs.org/lodash/latest', '{broken');
    const before = warm.urls.length;
    const second = await audit(PACKAGE_JSON, 'package.json', warm.deps);
    expect(states(second)).toEqual(states(first));
    expectInvariants(second, 2);
    // Only the corrupt URL (and whatever depends on it) is fetched again.
    const refetched = warm.urls.slice(before);
    expect(refetched.some((u) => u.includes('lodash'))).toBe(true);
    expect(refetched.some((u) => u.includes('left-pad'))).toBe(false);
  });

  it('a warm cache serves a second audit without any request', async () => {
    const h = makeHarness();
    await auditBoth(h.deps);
    const before = h.urls.length;
    const { py, npm } = await auditBoth(h.deps);
    expect(h.urls.length).toBe(before);
    expectInvariants(py, 2);
    expectInvariants(npm, 2);
  });
});
