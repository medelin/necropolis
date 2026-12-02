// SPDX-License-Identifier: AGPL-3.0-only

import { renderMarkdown, type AuditResult } from '@necropolis/core';
import { el } from './dom';

const DIALOG_ID = 'report-dialog';

/** Write to the clipboard through the async API. False when it is missing or denied. */
async function writeAsync(markdown: string): Promise<boolean> {
  try {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== 'function') return false;
    await clipboard.writeText(markdown);
    return true;
  } catch {
    return false;
  }
}

/** Fallback: a selectable text area plus the browser copy command. The text area is removed again. */
function writeWithTextArea(markdown: string): boolean {
  const doc = document;
  const area = el('textarea', {
    class: 'report-fallback',
    'aria-label': 'Markdown report',
    readonly: '',
    style: 'position:fixed;left:-9999px;top:0;width:1px;height:1px;',
  }, markdown);
  const previous = doc.activeElement instanceof HTMLElement ? doc.activeElement : undefined;
  try {
    doc.body.appendChild(area);
    area.focus();
    area.select();
    return typeof doc.execCommand === 'function' && doc.execCommand('copy') === true;
  } catch {
    return false;
  } finally {
    area.remove();
    previous?.focus();
  }
}

/** Last resort: show the Markdown in a dialog so the user can copy it by hand. */
function showDialog(markdown: string): void {
  const doc = document;
  doc.getElementById(DIALOG_ID)?.remove();
  const opener = doc.activeElement instanceof HTMLElement ? doc.activeElement : undefined;

  const titleId = `${DIALOG_ID}-title`;
  const dialog = el('div', {
    id: DIALOG_ID,
    class: 'report-dialog',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    tabindex: '-1',
  });
  dialog.appendChild(el('h2', { id: titleId }, 'Copy the report by hand'));
  dialog.appendChild(el('p', {}, 'Automatic copying was not allowed. Select the text below and copy it.'));
  const area = el('textarea', { class: 'report-text', readonly: '', rows: '16', 'aria-label': 'Markdown report' }, markdown);
  const close = el('button', { type: 'button', class: 'report-close' }, 'Close');
  dialog.appendChild(area);
  dialog.appendChild(close);

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      done();
    } else if (event.key === 'Tab') {
      // Two focusable controls: keep focus inside the dialog.
      const active = doc.activeElement;
      if (event.shiftKey && active === area) {
        event.preventDefault();
        close.focus();
      } else if (!event.shiftKey && active === close) {
        event.preventDefault();
        area.focus();
      }
    }
  }
  function done(): void {
    doc.removeEventListener('keydown', onKeydown, true);
    dialog.remove();
    if (opener?.isConnected) opener.focus();
  }
  close.addEventListener('click', done);
  doc.addEventListener('keydown', onKeydown, true);

  doc.body.appendChild(dialog);
  area.focus();
  area.select();
}

/**
 * Copy `renderMarkdown(result)`, unmodified, to the clipboard.
 * Order: async clipboard API, then a selectable text area with the copy command, then a dialog
 * for manual copying. Resolves 'copied' when one of the first two worked, 'failed' when the dialog was needed.
 */
export async function copyReport(result: AuditResult): Promise<'copied' | 'failed'> {
  const markdown = renderMarkdown(result);
  if (await writeAsync(markdown)) return 'copied';
  if (writeWithTextArea(markdown)) return 'copied';
  showDialog(markdown);
  return 'failed';
}
