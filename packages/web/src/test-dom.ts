// SPDX-License-Identifier: AGPL-3.0-only

import { JSDOM } from 'jsdom';

const NAMES = ['window', 'document', 'Node', 'HTMLElement', 'sessionStorage', 'localStorage'] as const;

/**
 * Test helper for files running in the node environment (the core audit needs it, see
 * live.test.ts): installs a fresh jsdom document and storage as globals and returns
 * a function that restores the previous globals.
 */
export function installDom(): () => void {
  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://necropolis.test/' });
  const win = dom.window as unknown as Record<string, unknown>;
  for (const n of NAMES) {
    saved.set(n, Object.getOwnPropertyDescriptor(g, n));
    Object.defineProperty(g, n, { value: win[n], configurable: true, writable: true });
  }
  return () => {
    for (const n of NAMES) {
      const d = saved.get(n);
      if (d) Object.defineProperty(g, n, d);
      else delete g[n];
    }
    dom.window.close();
  };
}
