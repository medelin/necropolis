// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult } from '@necropolis/core';
import { el } from './dom';
import { SAMPLE_CAPTURED_AT } from './modes';
import { runSample } from './sample';
import { renderTable } from './table/table';

/** Mount the application into the given root element. */
export function mountApp(root: HTMLElement): void {
  root.dataset.mounted = 'true';

  const link = el('a', { href: '#sample', id: 'try-sample' }, 'Try the ghost fleet sample');
  const status = el('p', { id: 'capture-date', 'aria-live': 'polite' });
  const warnings = el('ul', { id: 'warnings' });
  const view = el('div', { id: 'view' });

  link.addEventListener('click', (event) => {
    event.preventDefault();
    void showSample();
  });

  async function showSample(): Promise<void> {
    status.textContent = 'Reading the sample fleet…';
    let result: AuditResult;
    try {
      result = await runSample();
    } catch {
      status.textContent = 'The sample could not be read.';
      return;
    }
    status.textContent = `Sample mode. Captured ${SAMPLE_CAPTURED_AT.slice(0, 10)}; no network requests are made.`;
    warnings.replaceChildren(...result.warnings.map((w) => el('li', {}, w)));
    view.replaceChildren(renderTable(result));
  }

  const intro = el('p');
  intro.appendChild(link);
  root.append(intro, status, warnings, view);
}
