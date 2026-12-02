// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountApp } from './app';
import { runSample } from './sample';

function setup(hash: string): { root: HTMLElement; calls: () => number; getSample: () => Promise<Awaited<ReturnType<typeof runSample>>> } {
  window.location.hash = hash;
  document.body.replaceChildren();
  const root = document.createElement('main');
  document.body.appendChild(root);
  let n = 0;
  return {
    root,
    calls: () => n,
    getSample: () => {
      n++;
      return runSample();
    },
  };
}

const rows = (root: HTMLElement): number => root.querySelectorAll('table tbody tr').length;

describe('#sample fragment', { timeout: 30_000 }, () => {
  beforeEach(() => {
    window.location.hash = '';
  });
  afterEach(() => {
    window.location.hash = '';
  });

  it('runs the sample scan on first load when the hash is #sample', async () => {
    const s = setup('#sample');
    const app = mountApp(s.root, { sample: s.getSample });
    await app.whenIdle();
    expect(s.calls()).toBe(1);
    expect(rows(s.root)).toBe(30);
  });

  it('does nothing on first load without #sample', async () => {
    const s = setup('');
    const app = mountApp(s.root, { sample: s.getSample });
    await app.whenIdle();
    expect(s.calls()).toBe(0);
    expect(rows(s.root)).toBe(0);
  });

  it('runs the sample scan on hashchange to #sample', async () => {
    const s = setup('');
    const app = mountApp(s.root, { sample: s.getSample });
    window.location.hash = '#sample';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await app.whenIdle();
    expect(s.calls()).toBe(1);
    expect(rows(s.root)).toBe(30);
  });

  it('ignores hashchange to other fragments', async () => {
    const s = setup('');
    const app = mountApp(s.root, { sample: s.getSample });
    window.location.hash = '#other';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await app.whenIdle();
    expect(s.calls()).toBe(0);
  });

  it('starts no duplicate scan while one is in flight (hash and link click)', async () => {
    const s = setup('#sample');
    const app = mountApp(s.root, { sample: s.getSample });
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    (s.root.querySelector('#try-sample') as HTMLElement).click();
    await app.whenIdle();
    expect(s.calls()).toBe(1);
    expect(rows(s.root)).toBe(30);
  });
});
