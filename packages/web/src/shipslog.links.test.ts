// SPDX-License-Identifier: AGPL-3.0-only

import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { safeRegistryUrl } from '@necropolis/core';
import type { AuditResult, ScoredPackage } from '@necropolis/core';
import { closeShipsLog, openShipsLog } from './shipslog';
import { renderTable } from './table/table';
import { hostileUrl } from './test-gen-links';

function pkgWith(urls: (string | undefined)[], successorUrl: string | undefined): ScoredPackage {
  return {
    entry: { name: 'nose', ecosystem: 'pypi', pinnedVersion: '1.0.0' },
    state: 'wreck',
    contaminated: false,
    ringCount: 0,
    advisoryCount: 0,
    evidence: urls.map((u, i) => ({
      fact: `fact ${i}`,
      source_url: u as string,
      observed_at: '2025-01-02T03:04:05Z',
    })),
    epitaph: 'Here drifts nose.',
    successor: { name: 'pytest', source_url: successorUrl as string },
  };
}

const accepted = (urls: (string | undefined)[]): string[] =>
  urls.flatMap((u) => {
    const href = u === undefined ? undefined : safeRegistryUrl(u);
    return href === undefined ? [] : [href];
  });

afterEach(() => {
  closeShipsLog();
  document.body.replaceChildren();
});

describe('Property 7 (site level): link safety in the Ship\'s log and the Manifest', () => {
  // **Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9**
  it('every anchor has the canonical href and rel; rejected URLs stay plain text', () => {
    fc.assert(
      fc.property(fc.array(hostileUrl, { minLength: 0, maxLength: 6 }), hostileUrl, (urls, successorUrl) => {
        document.body.replaceChildren();
        const pkg = pkgWith(urls, successorUrl);
        const result: AuditResult = {
          summary: { alive: 0, adrift: 0, wreck: 1, unknown: 0, contaminated: 0 },
          packages: [pkg],
          warnings: [],
        };
        const table = renderTable(result);
        document.body.appendChild(table);
        const opener = table.querySelector<HTMLElement>('button')!;
        const dialog = openShipsLog(pkg, opener);

        const expectedLog = accepted([...urls, successorUrl]);
        const logLinks = Array.from(dialog.querySelectorAll('a'));
        expect(logLinks.map((a) => a.getAttribute('href'))).toEqual(expectedLog);

        const tableLinks = Array.from(table.querySelectorAll('a'));
        expect(tableLinks.map((a) => a.getAttribute('href'))).toEqual(accepted([successorUrl]));

        const all = Array.from(document.querySelectorAll('a[href]'));
        expect(all.length).toBe(logLinks.length + tableLinks.length);
        for (const a of all) {
          expect(a.getAttribute('rel')).toBe('noopener noreferrer');
          expect(['https:', 'http:']).toContain(new URL(a.getAttribute('href')!).protocol);
        }
        // Rejected labels remain as text: one "Source" per evidence item, link or not.
        expect((dialog.textContent!.match(/Source/g) ?? []).length).toBe(urls.length);
        expect(dialog.textContent).toContain('pytest');
        expect(table.querySelector('tbody td:last-child')!.textContent).toBe('pytest');
        closeShipsLog();
      }),
      { numRuns: 100 },
    );
  });
});
