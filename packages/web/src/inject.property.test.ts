// SPDX-License-Identifier: AGPL-3.0-only

import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { AuditResult, ScoredPackage } from '@necropolis/core';
import { mountApp } from './app';
import { closeShipsLog } from './shipslog';
import { hostileText } from './test-gen-inert';

interface Strings {
  name: string;
  version: string;
  detail: string;
  fact: string;
  epitaph: string;
  warning: string;
  successor: string;
}

function build(s: Strings): AuditResult {
  const hostile: ScoredPackage = {
    entry: { name: s.name, ecosystem: 'npm', pinnedVersion: s.version },
    state: 'wreck',
    contaminated: true,
    ringCount: 1,
    advisoryCount: 1,
    evidence: [{ fact: s.fact, source_url: 'https://example.org/e', observed_at: '2025-01-02T03:04:05Z' }],
    epitaph: s.epitaph,
    successor: { name: s.successor, source_url: 'https://example.org/s' },
    lastPublishedAt: '2015-06-02T00:00:00Z',
    wreckReason: 'deprecated',
    signalDetail: s.detail,
  };
  const other: ScoredPackage = {
    entry: { name: 'other', ecosystem: 'pypi', pinnedVersion: '2.0' },
    state: 'alive',
    contaminated: false,
    ringCount: 0,
    advisoryCount: 0,
    evidence: [],
    epitaph: 'Here sails other.',
    lastPublishedAt: '2025-06-02T00:00:00Z',
  };
  return {
    summary: { alive: 1, adrift: 0, wreck: 1, unknown: 0, contaminated: 1 },
    packages: [hostile, other],
    warnings: [s.warning],
  };
}

const BENIGN: Strings = { name: 'x', version: '1', detail: 'x', fact: 'x', epitaph: 'x', warning: 'x', successor: 'x' };

async function render(s: Strings): Promise<HTMLElement> {
  window.location.hash = '';
  document.body.replaceChildren();
  const root = document.createElement('main');
  document.body.appendChild(root);
  const app = mountApp(root, { sample: async () => build(s) });
  (root.querySelector('#try-sample') as HTMLElement).click();
  await app.whenIdle();
  // Open the Ship's log from the scene object of the hostile package.
  const ship = root.querySelector<SVGElement>('g[role="button"][data-state="wreck"]')!;
  ship.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return root;
}

function everyElement(): Element[] {
  return Array.from(document.documentElement.querySelectorAll('*'));
}

function tagCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const node of everyElement()) {
    const key = `${node.namespaceURI}:${node.localName}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

afterEach(() => {
  closeShipsLog();
  document.body.replaceChildren();
});

describe('Property 8 (site level): registry text is inert', () => {
  // **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6**
  it('hostile strings add no elements or on* attributes and appear literally', async () => {
    await render(BENIGN);
    const baseline = tagCounts();
    closeShipsLog();

    const strings = fc.record({
      name: hostileText,
      version: hostileText,
      detail: hostileText,
      fact: hostileText,
      epitaph: hostileText,
      warning: hostileText,
      successor: hostileText,
    });
    const samples = fc.sample(strings, 25);
    for (const s of samples) {
      const root = await render(s);
      expect(tagCounts()).toEqual(baseline);
      for (const node of everyElement()) {
        for (const attr of Array.from(node.attributes)) {
          expect(attr.name.toLowerCase().startsWith('on')).toBe(false);
        }
      }
      const dialog = document.getElementById('shipslog')!;
      expect(dialog.querySelector('h2')!.textContent).toBe(`Ship's log: ${s.name}`);
      expect(dialog.getAttribute('aria-labelledby')).toBe('shipslog-title');
      expect(dialog.querySelector('.evidence-fact')!.textContent).toBe(s.fact);
      expect(dialog.querySelector('.epitaph')!.textContent).toBe(s.epitaph);
      expect(dialog.querySelector('.successor a')!.textContent).toBe(s.successor);
      expect(root.querySelector('#warnings li')!.textContent).toBe(s.warning);
      const row = root.querySelector('tbody tr[data-state="wreck"]')!;
      expect(row.querySelector('th button')!.textContent).toBe(s.name);
      expect(row.querySelectorAll('td')[1]!.textContent).toBe(s.version);
      const ship = root.querySelector('g[role="button"][data-state="wreck"]')!;
      expect(ship.getAttribute('data-package')).toBe(s.name);
      expect(ship.getAttribute('aria-label')!.startsWith(s.name)).toBe(true);
      expect(ship.querySelector('title')!.textContent!.startsWith(s.name)).toBe(true);
      // The summary holds counts only.
      expect(root.querySelector('#summary')!.textContent).toBe('2 packages: 1 in formation, 0 adrift, 1 wreck, 1 contaminated');
      closeShipsLog();
    }
  });
});
