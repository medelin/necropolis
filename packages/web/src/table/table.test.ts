// SPDX-License-Identifier: AGPL-3.0-only

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AuditResult, ScoredPackage } from '@necropolis/core';
import { COLUMNS, renderTable, sortRows, type ManifestRow } from './table';
import { FIXED_URLS, expectLinkOutcome, hostileUrl } from '../test-gen-links';
import { HOSTILE_PAYLOADS, hostileText } from '../test-gen-inert';

function pkg(
  name: string,
  over: Partial<ScoredPackage> = {},
  successor?: { name: string; source_url: string },
): ScoredPackage {
  return {
    entry: { name, ecosystem: 'pypi', pinnedVersion: '1.0.0' },
    state: 'alive',
    contaminated: false,
    ringCount: 0,
    advisoryCount: 0,
    evidence: [],
    epitaph: '',
    ...(successor ? { successor: successor as ScoredPackage['successor'] } : {}),
    ...over,
  };
}

function resultOf(packages: ScoredPackage[]): AuditResult {
  return {
    summary: { alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 },
    packages,
    warnings: [],
  };
}

describe('Manifest table', () => {
  // **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6**
  it('has the specified columns and one row per package', () => {
    const t = renderTable(resultOf([pkg('b'), pkg('a', { contaminated: true, advisoryCount: 2 })]));
    const heads = Array.from(t.querySelectorAll('thead th')).map((th) => th.textContent);
    expect(heads).toEqual([...COLUMNS]);
    expect(t.querySelectorAll('thead th[scope="col"]').length).toBe(8);
    const rows = t.querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0]!.querySelector('th')!.textContent).toBe('a'); // contaminated first
    expect(rows[0]!.querySelectorAll('td')[5]!.textContent).toBe('2');
  });

  it('shows dashes for no pin and "no signal" for no release date', () => {
    const p = pkg('x', { state: 'unknown' });
    p.entry = { name: 'x', ecosystem: 'npm' };
    const cells = renderTable(resultOf([p])).querySelectorAll('tbody td');
    expect(cells[1]!.textContent).toBe('—');
    expect(cells[3]!.textContent).toBe('no signal');
    expect(cells[4]!.textContent).toBe('—');
    expect(cells[6]!.textContent).toBe('—');
  });

  it('renders a clean successor as a link and a hostile one as text', () => {
    const ok = renderTable(
      resultOf([pkg('a', {}, { name: 'pytest', source_url: 'https://example.org/s' })]),
    );
    expect(ok.querySelector('a')!.getAttribute('href')).toBe('https://example.org/s');
    const bad = renderTable(
      resultOf([pkg('a', {}, { name: 'pytest', source_url: 'javascript:alert(1)' })]),
    );
    expect(bad.querySelector('a')).toBeNull();
    expect(bad.querySelectorAll('tbody td')[6]!.textContent).toBe('pytest');
  });
});

describe('Manifest table: hostile data', () => {
  // **Validates: Requirements 17.8, 18.5**
  it('renders hostile package names as literal text and adds no elements', () => {
    const baseline = renderTable(resultOf([pkg('x')])).querySelectorAll('*').length;
    for (const payload of HOSTILE_PAYLOADS) {
      const t = renderTable(resultOf([pkg(payload)]));
      expect(t.querySelector('tbody th')!.textContent).toBe(payload);
      expect(t.querySelectorAll('*').length).toBe(baseline);
    }
    fc.assert(
      fc.property(hostileText, (name) => {
        const t = renderTable(resultOf([pkg(name)]));
        expect(t.querySelector('tbody th')!.textContent).toBe(name);
        expect(t.querySelectorAll('*').length).toBe(baseline);
        for (const node of Array.from(t.querySelectorAll('*'))) {
          for (const a of Array.from(node.attributes)) {
            expect(a.name.toLowerCase().startsWith('on')).toBe(false);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it('renders successor URLs through safeLink for every hostile URL', () => {
    for (const url of FIXED_URLS) {
      const t = renderTable(resultOf([pkg('a', {}, { name: 'S', source_url: url })]));
      const cell = t.querySelectorAll('tbody td')[6]!;
      expectLinkOutcome(cell.firstChild!, 'S', url);
    }
    fc.assert(
      fc.property(hostileUrl, hostileText, (url, label) => {
        const t = renderTable(
          resultOf([pkg('a', {}, { name: label, source_url: url as string })]),
        );
        const cell = t.querySelectorAll('tbody td')[6]!;
        expectLinkOutcome(cell.firstChild!, label, url);
        expect(cell.children.length).toBeLessThanOrEqual(1);
      }),
      { numRuns: 100 },
    );
  });
});

describe('Manifest table: sorting', () => {
  // **Validates: Requirements 5.9**
  const packages = [
    pkg('delta', { state: 'wreck', advisoryCount: 0 }),
    pkg('alpha', { contaminated: true, advisoryCount: 4 }, { name: 'pytest', source_url: 'https://example.org/s' }),
    pkg('charlie', { state: 'adrift', advisoryCount: 10 }),
    pkg('bravo', { state: 'unknown', advisoryCount: 2 }),
  ];
  const rowKey = (tr: Element) => tr.outerHTML;
  const names = (t: HTMLElement) =>
    Array.from(t.querySelectorAll('tbody tr')).map((tr) => tr.getAttribute('data-package'));

  it('keeps the row multiset unchanged for every column and direction', () => {
    const t = renderTable(resultOf(packages));
    const before = Array.from(t.querySelectorAll('tbody tr')).map(rowKey).sort();
    const buttons = Array.from(t.querySelectorAll<HTMLButtonElement>('thead button'));
    expect(buttons.length).toBe(COLUMNS.length);
    for (const b of buttons) {
      for (let click = 0; click < 3; click++) {
        b.click();
        const after = Array.from(t.querySelectorAll('tbody tr')).map(rowKey).sort();
        expect(after).toEqual(before);
      }
    }
  });

  it('sets aria-sort, cycles asc, desc, Scene order, and sorts numerically', () => {
    const t = renderTable(resultOf(packages));
    const scene = names(t);
    const th = (i: number) => t.querySelectorAll('thead th')[i]!;
    const click = (i: number) => t.querySelectorAll<HTMLButtonElement>('thead button')[i]!.click();
    click(6);
    expect(th(6).getAttribute('aria-sort')).toBe('ascending');
    expect(names(t)).toEqual(['delta', 'bravo', 'alpha', 'charlie']);
    click(6);
    expect(th(6).getAttribute('aria-sort')).toBe('descending');
    expect(names(t)).toEqual(['charlie', 'alpha', 'bravo', 'delta']);
    click(1);
    expect(th(6).hasAttribute('aria-sort')).toBe(false);
    expect(th(1).getAttribute('aria-sort')).toBe('ascending');
    click(1);
    click(1);
    expect(t.querySelector('[aria-sort]')).toBeNull();
    expect(names(t)).toEqual(scene);
  });

  it('keeps the Scene order by default and sorts rows without successor last', () => {
    const t = renderTable(resultOf(packages));
    expect(names(t)[0]).toBe('alpha');
    const rows: ManifestRow[] = [
      { name: 'a', ecosystem: 'npm', pinnedVersion: '—', state: 'alive', lastRelease: 'no signal', signals: '—', advisories: 0 },
      { name: 'b', ecosystem: 'npm', pinnedVersion: '—', state: 'alive', lastRelease: 'no signal', signals: '—', advisories: 0, successor: { name: 'z', source_url: 'https://example.org' } },
    ];
    expect(sortRows(rows, 'successor', 'desc').map((r) => r.name)).toEqual(['b', 'a']);
    expect(sortRows(rows, 'successor').map((r) => r.name)).toEqual(['b', 'a']);
  });

  it('sortRows returns a permutation of its input for any key', () => {
    const keys: (keyof ManifestRow)[] = ['name', 'ecosystem', 'pinnedVersion', 'state', 'lastRelease', 'signals', 'advisories', 'successor'];
    fc.assert(
      fc.property(
        fc.array(fc.record({ name: hostileText, advisories: fc.nat(20) }), { maxLength: 20 }),
        fc.constantFrom(...keys),
        fc.constantFrom('asc' as const, 'desc' as const),
        (items, key, dir) => {
          const rows: ManifestRow[] = items.map((i) => ({
            name: i.name, ecosystem: 'pypi', pinnedVersion: '1', state: 'alive',
            lastRelease: 'no signal', signals: '—', advisories: i.advisories,
          }));
          const out = sortRows(rows, key, dir);
          expect(out.length).toBe(rows.length);
          expect([...out].sort((a, b) => rows.indexOf(a) - rows.indexOf(b))).toEqual(rows);
          for (const r of out) expect(rows.includes(r)).toBe(true);
        },
      ),
      { numRuns: 50 },
    );
  });
});
