// SPDX-License-Identifier: AGPL-3.0-only

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AuditResult, ScoredPackage } from '@necropolis/core';
import { COLUMNS, renderTable } from './table';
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
