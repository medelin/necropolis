// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it } from 'vitest';
import type { ScoredPackage } from '@necropolis/core';
import { closeShipsLog, openShipsLog } from './shipslog';

const PKG: ScoredPackage = {
  entry: { name: 'nose', ecosystem: 'pypi', pinnedVersion: '1.3.7' },
  state: 'wreck',
  contaminated: false,
  ringCount: 0,
  advisoryCount: 0,
  evidence: [
    { fact: 'Last release 2 June 2015', source_url: 'https://pypi.org/project/nose/', observed_at: '2025-01-02T03:04:05Z' },
    { fact: 'Classifier Inactive', source_url: 'javascript:alert(1)', observed_at: '2025-01-02T03:04:05Z' },
  ],
  epitaph: 'Here drifts nose. Last transmission: 2 June 2015. Survived by pytest.',
  successor: { name: 'pytest', source_url: 'https://docs.pytest.org/' },
};

function setup(): HTMLButtonElement {
  document.body.replaceChildren();
  const opener = document.createElement('button');
  opener.textContent = 'nose';
  document.body.appendChild(opener);
  opener.focus();
  return opener;
}

const key = (k: string, shiftKey = false) =>
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));

afterEach(() => {
  closeShipsLog();
  document.body.replaceChildren();
});

describe("Ship's log", () => {
  it('is a dialog named with the package', () => {
    const d = openShipsLog(PKG, setup());
    expect(d.getAttribute('role')).toBe('dialog');
    const name = document.getElementById(d.getAttribute('aria-labelledby')!)!.textContent;
    expect(name).toContain('nose');
  });

  it('lists every evidence item with fact, link or text, and time', () => {
    const d = openShipsLog(PKG, setup());
    const items = d.querySelectorAll('.evidence-item');
    expect(items.length).toBe(2);
    expect(items[0]!.querySelector('.evidence-fact')!.textContent).toBe('Last release 2 June 2015');
    expect(items[0]!.querySelector('a')!.getAttribute('href')).toBe('https://pypi.org/project/nose/');
    expect(items[1]!.querySelector('a')).toBeNull();
    for (const li of items) expect(li.querySelector('time')!.textContent).toBe('2025-01-02 03:04 UTC');
  });

  it('shows the epitaph verbatim and the successor without a replace action', () => {
    const d = openShipsLog(PKG, setup());
    expect(d.querySelector('.epitaph')!.textContent).toBe(PKG.epitaph);
    expect(d.querySelector('.successor a')!.textContent).toBe('pytest');
    const labels = Array.from(d.querySelectorAll('button')).map((b) => b.textContent);
    expect(labels).toEqual(['Close']);
    expect(d.textContent!.toLowerCase()).not.toMatch(/replace now|install|apply/);
  });

  it('keeps focus inside and wraps Tab in both directions', () => {
    const d = openShipsLog(PKG, setup());
    expect(document.activeElement).toBe(d);
    const items = Array.from(d.querySelectorAll<HTMLElement>('a[href], button'));
    const first = items[0]!;
    const last = items[items.length - 1]!;
    last.focus();
    key('Tab');
    expect(document.activeElement).toBe(first);
    key('Tab', true);
    expect(document.activeElement).toBe(last);
    document.body.querySelector<HTMLElement>('button:not(.shipslog-close)')!.focus();
    expect(d.contains(document.activeElement)).toBe(true);
  });

  it('closes on Escape and returns focus to the opener', () => {
    const opener = setup();
    openShipsLog(PKG, opener);
    key('Escape');
    expect(document.getElementById('shipslog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
