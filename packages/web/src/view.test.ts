// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditResult } from '@necropolis/core';
import { mountApp } from './app';
import { VIEW_STORAGE_KEY, loadView } from './view';

/** In-memory Storage: the test runtime's own `localStorage` is not a reliable jsdom storage. */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}
beforeAll(() => {
  Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true, writable: true });
});

const RESULT: AuditResult = { summary: { alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 }, packages: [], warnings: [] };

function mount(): { root: HTMLElement; samples: () => number; idle: () => Promise<void> } {
  window.location.hash = '';
  document.body.replaceChildren();
  const root = document.createElement('main');
  document.body.appendChild(root);
  let n = 0;
  const app = mountApp(root, {
    sample: async () => {
      n++;
      return RESULT;
    },
  });
  return { root, samples: () => n, idle: () => app.whenIdle() };
}

const button = (root: HTMLElement, id: string) => root.querySelector(`#${id}`) as HTMLButtonElement;

describe('View_Toggle', () => {
  beforeEach(() => localStorage.clear());

  it('starts on the scene and exposes the current view with aria-pressed', () => {
    const { root } = mount();
    expect(button(root, 'view-scene').getAttribute('aria-pressed')).toBe('true');
    expect(button(root, 'view-manifest').getAttribute('aria-pressed')).toBe('false');
    expect((root.querySelector('#manifest-view') as HTMLElement).hidden).toBe(true);
  });

  it('switches views without re-running the audit and stores the choice', async () => {
    const { root, samples, idle } = mount();
    (root.querySelector('#try-sample') as HTMLElement).click();
    await idle();
    expect(samples()).toBe(1);
    button(root, 'view-manifest').click();
    expect((root.querySelector('#scene-view') as HTMLElement).hidden).toBe(true);
    expect((root.querySelector('#manifest-view') as HTMLElement).hidden).toBe(false);
    expect(localStorage.getItem(VIEW_STORAGE_KEY)).toBe('manifest');
    button(root, 'view-scene').click();
    expect((root.querySelector('#scene-view') as HTMLElement).hidden).toBe(false);
    expect(samples()).toBe(1);
  });

  it('restores the stored choice on load', () => {
    localStorage.setItem(VIEW_STORAGE_KEY, 'manifest');
    expect(loadView()).toBe('manifest');
    const { root } = mount();
    expect(button(root, 'view-manifest').getAttribute('aria-pressed')).toBe('true');
    expect((root.querySelector('#scene-view') as HTMLElement).hidden).toBe(true);
  });

  it('falls back to the scene for an unknown stored value', () => {
    localStorage.setItem(VIEW_STORAGE_KEY, 'bogus');
    expect(loadView()).toBe('scene');
  });
});

describe('Skip to table view', () => {
  beforeEach(() => localStorage.clear());

  it('is the first focusable element, shows the Manifest and moves focus to it', () => {
    const { root } = mount();
    const focusable = root.querySelectorAll('a[href], button, input, textarea, [tabindex]:not([tabindex="-1"])');
    const first = focusable[0] as HTMLElement;
    expect(first.textContent).toBe('Skip to table view');
    first.click();
    const manifest = root.querySelector('#manifest-view') as HTMLElement;
    expect(manifest.hidden).toBe(false);
    expect(document.activeElement).toBe(manifest);
    expect(button(root, 'view-manifest').getAttribute('aria-pressed')).toBe('true');
  });
});
