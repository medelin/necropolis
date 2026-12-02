// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FixtureNotFoundError, makeFixtureFetch } from '@necropolis/core';
import type { AuditResult } from '@necropolis/core';
import { SAMPLE_CAPTURED_AT, fixtureLoader } from './modes';
import { runSample } from './sample';
import { COLUMNS, renderTable } from './table/table';

const FIXTURES_DIR = fileURLToPath(new URL('../../../fixtures/', import.meta.url));

function jsonFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    // fixtures/hooks holds recorded Kiro hook events, not registry data for the sample.
    if (statSync(p).isDirectory()) {
      if (name !== 'hooks') out.push(...jsonFiles(p));
    }
    else if (name.endsWith('.json')) out.push(p);
  }
  return out;
}

describe('Property 5: sample mode is offline-safe', () => {
  // **Validates: Requirements 2.3, 2.4, 2.6, 2.7**
  let result: AuditResult;
  const fetchCalls: unknown[] = [];
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    globalThis.fetch = ((...args: unknown[]) => {
      fetchCalls.push(args[0]);
      throw new Error(`Unexpected network call: ${String(args[0])}`);
    }) as typeof fetch;
    result = await runSample();
  }, 60_000);

  afterAll(() => {
    globalThis.fetch = realFetch;
  });

  it('makes no call to globalThis.fetch while scanning the sample', () => {
    expect(fetchCalls).toEqual([]);
    expect(result.packages.length).toBeGreaterThan(0);
  });

  it('fails a URL without a fixture with a FixtureNotFoundError naming the URL', async () => {
    const url = 'https://pypi.org/pypi/no-such-package-xyz/json';
    const f = makeFixtureFetch(fixtureLoader);
    const err = await f(url).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(FixtureNotFoundError);
    expect((err as Error).message).toContain(url);
    expect(fetchCalls).toEqual([]);
  });

  it('SAMPLE_CAPTURED_AT equals the newest capturedAt among the fixture files', () => {
    let newest = 0;
    for (const file of jsonFiles(FIXTURES_DIR)) {
      const data = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (data && typeof data === 'object' && 'capturedAt' in data) {
        const t = Date.parse(String((data as { capturedAt: unknown }).capturedAt));
        if (!Number.isNaN(t)) newest = Math.max(newest, t);
      }
    }
    expect(newest).toBeGreaterThan(0);
    expect(Date.parse(SAMPLE_CAPTURED_AT)).toBe(newest);
  });

  describe('Manifest table for the real sample result', () => {
    let table: HTMLTableElement;
    const g = globalThis as Record<string, unknown>;
    const saved: Record<string, unknown> = {};
    const names = ['document', 'Node', 'HTMLElement'];

    beforeAll(() => {
      const dom = new JSDOM('<!doctype html><body></body>');
      for (const n of names) {
        saved[n] = g[n];
        g[n] = (dom.window as unknown as Record<string, unknown>)[n];
      }
      table = renderTable(result);
    });

    afterAll(() => {
      for (const n of names) {
        if (saved[n] === undefined) delete g[n];
        else g[n] = saved[n];
      }
    });

    it('has the specified columns', () => {
      const heads = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent);
      expect(heads).toEqual([...COLUMNS]);
      expect(heads).toEqual([
        'Package',
        'Ecosystem',
        'Pinned version',
        'State',
        'Last release',
        'Signals',
        'Advisories',
        'Successor',
      ]);
    });

    it('has one row per package', () => {
      expect(table.querySelectorAll('tbody tr').length).toBe(result.packages.length);
    });

    function rowOf(name: string): Element {
      const row = Array.from(table.querySelectorAll('tbody tr')).find(
        (r) => r.querySelector('th')?.textContent === name,
      );
      expect(row, `row for ${name}`).toBeDefined();
      return row!;
    }

    it('shows nose as a wreck', () => {
      const cells = rowOf('nose').querySelectorAll('td');
      expect(cells[2]!.textContent).toBe('wreck');
      expect(result.packages.find((p) => p.entry.name === 'nose')?.state).toBe('wreck');
    });

    it('shows pycrypto as contaminated', () => {
      const cells = rowOf('pycrypto').querySelectorAll('td');
      expect(Number(cells[5]!.textContent)).toBeGreaterThan(0);
      const pkg = result.packages.find((p) => p.entry.name === 'pycrypto');
      expect(pkg?.contaminated).toBe(true);
    });
  });
});

vi.setConfig({ testTimeout: 60_000 });
