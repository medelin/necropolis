// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult, ScoredPackage } from '@necropolis/core';
import { el, safeLink } from '../dom';
import { objectOrder } from '../scene/layout';

export const COLUMNS = [
  'Package',
  'Ecosystem',
  'Pinned version',
  'State',
  'Last release',
  'Signals',
  'Advisories',
  'Successor',
] as const;

/** Scene order: contaminated first, then alphabetical by name (one implementation, shared with the layout). */
export { objectOrder };

function lastRelease(pkg: ScoredPackage): string {
  if (!pkg.lastPublishedAt) return 'no signal';
  const t = Date.parse(pkg.lastPublishedAt);
  if (Number.isNaN(t)) return 'no signal';
  return new Date(t).toISOString().slice(0, 10);
}

function signals(pkg: ScoredPackage): string {
  switch (pkg.wreckReason) {
    case 'deprecated':
      return 'deprecated';
    case 'yanked':
      return 'yanked';
    case 'inactive':
      return 'Inactive';
    case 'presumed':
      return 'presumed lost';
    default:
      return '—';
  }
}

/** Build the Manifest table: a full equivalent of the scene. */
export function renderTable(
  result: AuditResult,
  onOpen?: (pkg: ScoredPackage, opener: HTMLElement) => void,
): HTMLTableElement {
  const table = el('table', { id: 'manifest' });
  table.appendChild(el('caption', {}, 'Manifest'));

  const headRow = el('tr');
  for (const name of COLUMNS) headRow.appendChild(el('th', { scope: 'col' }, name));
  table.appendChild(el('thead')).appendChild(headRow);

  const body = el('tbody');
  for (const pkg of objectOrder(result.packages)) {
    const row = el('tr', {
      'data-package': pkg.entry.name,
      'data-state': pkg.state,
      'data-contaminated': String(pkg.contaminated),
    });
    const nameCell = el('th', { scope: 'row' });
    const nameButton = el('button', { type: 'button', class: 'name-button' }, pkg.entry.name);
    nameButton.setAttribute('aria-haspopup', 'dialog');
    nameButton.addEventListener('click', () => onOpen?.(pkg, nameButton));
    nameCell.appendChild(nameButton);
    row.appendChild(nameCell);
    row.appendChild(el('td', {}, pkg.entry.ecosystem));
    row.appendChild(el('td', {}, pkg.entry.pinnedVersion ?? '—'));
    row.appendChild(el('td', {}, pkg.state));
    row.appendChild(el('td', {}, lastRelease(pkg)));
    row.appendChild(el('td', {}, signals(pkg)));
    row.appendChild(el('td', {}, String(pkg.advisoryCount)));
    const successorCell = el('td');
    if (pkg.successor) {
      successorCell.appendChild(safeLink(pkg.successor.name, pkg.successor.source_url));
    } else {
      successorCell.textContent = '—';
    }
    row.appendChild(successorCell);
    body.appendChild(row);
  }
  table.appendChild(body);
  return table;
}
