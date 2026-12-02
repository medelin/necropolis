// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMarkdown } from '@necropolis/core';
import type { AuditResult } from '@necropolis/core';
import { mountApp } from './app';
import { copyReport } from './report';
import { runSample } from './sample';

const HOSTILE = '<img src=x onerror=alert(1)><script>alert(2)</script>&"\'';

let sample: AuditResult;
const order: string[] = [];

function setClipboard(writeText: ((text: string) => Promise<void>) | undefined): void {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText ? { writeText } : undefined,
  });
}

function setExecCommand(fn: ((cmd: string) => boolean) | undefined): void {
  Object.defineProperty(document, 'execCommand', { configurable: true, writable: true, value: fn });
}

function hostile(result: AuditResult): AuditResult {
  const packages = result.packages.map((p) => ({ ...p, entry: { ...p.entry, name: HOSTILE } }));
  return { ...result, packages };
}

beforeEach(async () => {
  document.body.replaceChildren();
  order.length = 0;
  sample ??= await runSample();
});

afterEach(() => {
  setClipboard(undefined);
  setExecCommand(undefined);
  vi.restoreAllMocks();
});

describe('copyReport', () => {
  it('writes exactly the core renderMarkdown output to the clipboard', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    setClipboard(writeText);
    const execCommand = vi.fn(() => true);
    setExecCommand(execCommand);

    expect(await copyReport(sample)).toBe('copied');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]![0]).toBe(renderMarkdown(sample));
    expect(execCommand).not.toHaveBeenCalled();
    expect(document.getElementById('report-dialog')).toBeNull();
  });

  it('falls back to the text area and copy command when the clipboard API is denied', async () => {
    setClipboard(async () => {
      order.push('async');
      throw new Error('denied');
    });
    let areaValue: string | undefined;
    setExecCommand((cmd) => {
      order.push(`exec:${cmd}`);
      const area = document.querySelector('textarea.report-fallback') as HTMLTextAreaElement | null;
      areaValue = area?.value;
      return true;
    });

    expect(await copyReport(sample)).toBe('copied');
    expect(order).toEqual(['async', 'exec:copy']);
    expect(areaValue).toBe(renderMarkdown(sample));
    expect(document.querySelector('textarea.report-fallback')).toBeNull();
    expect(document.getElementById('report-dialog')).toBeNull();
  });

  it('falls back to the text area when the clipboard API is missing', async () => {
    setClipboard(undefined);
    const execCommand = vi.fn(() => true);
    setExecCommand(execCommand);
    expect(await copyReport(sample)).toBe('copied');
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('shows the dialog last, after the async API and the copy command both failed', async () => {
    setClipboard(async () => {
      order.push('async');
      throw new Error('denied');
    });
    setExecCommand((cmd) => {
      order.push(`exec:${cmd}`);
      return false;
    });

    expect(await copyReport(sample)).toBe('failed');
    expect(order).toEqual(['async', 'exec:copy']);
    const dialog = document.getElementById('report-dialog')!;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect((dialog.querySelector('textarea') as HTMLTextAreaElement).value).toBe(renderMarkdown(sample));
  });

  it('treats a throwing copy command like a failed one', async () => {
    setClipboard(undefined);
    setExecCommand(() => {
      throw new Error('nope');
    });
    expect(await copyReport(sample)).toBe('failed');
    expect(document.getElementById('report-dialog')).not.toBeNull();
  });

  it('keeps hostile package names as text in the fallback dialog', async () => {
    setClipboard(undefined);
    setExecCommand(() => false);
    const result = hostile(sample);

    await copyReport(result);
    const dialog = document.getElementById('report-dialog')!;
    const tags = [...dialog.querySelectorAll('*')].map((n) => n.tagName).sort();
    expect(tags).toEqual(['BUTTON', 'H2', 'P', 'TEXTAREA']);
    expect(dialog.querySelector('img, script')).toBeNull();
    for (const node of dialog.querySelectorAll('*')) {
      expect(node.getAttributeNames().some((a) => a.startsWith('on'))).toBe(false);
    }
    const area = dialog.querySelector('textarea') as HTMLTextAreaElement;
    expect(area.value).toBe(renderMarkdown(result));
    expect(area.value).toContain('alert(1)');
  });

  it('closes the dialog with Escape and returns focus to the opener', async () => {
    setClipboard(undefined);
    setExecCommand(() => false);
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    await copyReport(sample);
    expect(document.getElementById('report-dialog')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('report-dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('Copy report button', () => {
  it('is disabled with no result and enabled once a result is shown', async () => {
    const root = document.createElement('main');
    document.body.appendChild(root);
    const app = mountApp(root, { sample: () => Promise.resolve(sample) });
    const button = document.getElementById('copy-report') as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    (document.getElementById('try-sample') as HTMLElement).click();
    await app.whenIdle();
    expect(button.disabled).toBe(false);
  });

  it('copies the current result and shows a status message', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    setClipboard(writeText);
    const root = document.createElement('main');
    document.body.appendChild(root);
    const app = mountApp(root, { sample: () => Promise.resolve(sample) });
    (document.getElementById('try-sample') as HTMLElement).click();
    await app.whenIdle();

    (document.getElementById('copy-report') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toBe(renderMarkdown(sample));
    const status = document.getElementById('report-status')!;
    await vi.waitFor(() => expect(status.textContent).not.toBe(''));
    expect(status.getAttribute('role')).toBe('status');
    expect(document.getElementById('report-dialog')).toBeNull();
  });
});
