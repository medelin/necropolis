// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoreDeps } from '@necropolis/core';
import { mountApp } from './app';
import { detectKind } from './input';
import { installDom } from './test-dom';

describe('detectKind', () => {
  it('uses the file name first', () => {
    expect(detectKind('requirements.txt', '{"dependencies":{}}')).toBe('requirements.txt');
    expect(detectKind('package.json', 'flask==2.0')).toBe('package.json');
    expect(detectKind('C:\\proj\\package.json', '')).toBe('package.json');
  });

  it('treats pasted JSON object text as package.json', () => {
    expect(detectKind(undefined, '{"dependencies":{"left-pad":"1.0.0"}}')).toBe('package.json');
    expect(detectKind(undefined, '  \n{"a":1}\n')).toBe('package.json');
  });

  it('treats a JSON array, plain text and empty text as requirements.txt', () => {
    expect(detectKind(undefined, '["a","b"]')).toBe('requirements.txt');
    expect(detectKind(undefined, 'flask==2.0.0\nrequests')).toBe('requirements.txt');
    expect(detectKind(undefined, '')).toBe('requirements.txt');
    expect(detectKind(undefined, '"just a string"')).toBe('requirements.txt');
  });

  it('falls back to content for an unrecognised file name', () => {
    expect(detectKind('deps.lst', '{"dependencies":{}}')).toBe('package.json');
    expect(detectKind('deps.lst', 'flask')).toBe('requirements.txt');
  });
});

function notFound(): Response {
  return new Response('{}', { status: 404 });
}

describe('live-mode input handling', () => {
  let root: HTMLElement;
  let fetchCalls: string[];
  let pending: Array<(r: Response) => void>;
  let makeDeps: ReturnType<typeof vi.fn<() => CoreDeps>>;

  let restoreDom: () => void;

  afterEach(() => restoreDom());

  beforeEach(() => {
    restoreDom = installDom();
    document.body.replaceChildren();
    root = document.createElement('main');
    document.body.appendChild(root);
    fetchCalls = [];
    pending = [];
    makeDeps = vi.fn<() => CoreDeps>(() => ({
      fetch: (url: string) => {
        fetchCalls.push(url);
        return new Promise<Response>((resolve) => pending.push(resolve));
      },
      clock: { now: () => Date.now() },
      cache: { get: () => undefined, set: () => undefined },
    }));
  });

  const q = <T extends Element>(sel: string): T => root.querySelector<T>(sel)!;

  it('shows a message and issues no request when no manifest is given', async () => {
    const app = mountApp(root, { live: makeDeps });
    q<HTMLButtonElement>('#scan').click();
    await app.whenIdle();
    expect(q('#input-message').textContent).toMatch(/manifest/i);
    expect(makeDeps).not.toHaveBeenCalled();
    expect(fetchCalls).toEqual([]);
  });

  it('treats whitespace-only text as no manifest', async () => {
    const app = mountApp(root, { live: makeDeps });
    q<HTMLTextAreaElement>('#manifest-text').value = '  \n ';
    q<HTMLButtonElement>('#scan').click();
    await app.whenIdle();
    expect(q('#input-message').textContent).toMatch(/manifest/i);
    expect(fetchCalls).toEqual([]);
  });

  it('shows the warnings and a table with no rows when nothing is recognised', async () => {
    const app = mountApp(root, { live: makeDeps });
    q<HTMLTextAreaElement>('#manifest-text').value = '-e git+https://example.invalid/x.git\n!!! nonsense !!!\n';
    q<HTMLButtonElement>('#scan').click();
    await app.whenIdle();
    expect(q('#warnings-region').querySelectorAll('li').length).toBeGreaterThan(0);
    expect(q('#manifest')).not.toBeNull();
    expect(q('#manifest').querySelectorAll('tbody tr').length).toBe(0);
    expect(fetchCalls).toEqual([]);
  });

  it('shows an announced progress status while a scan runs and clears it after', async () => {
    const app = mountApp(root, { live: makeDeps });
    const status = q('#scan-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');

    q<HTMLTextAreaElement>('#manifest-text').value = 'flask\n';
    q<HTMLButtonElement>('#scan').click();
    await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0));
    expect(status.textContent).not.toBe('');

    for (const resolve of pending) resolve(notFound());
    await app.whenIdle();
    expect(status.textContent).toBe('');
  });
});
