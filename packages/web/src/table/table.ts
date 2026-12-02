// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult, ScoredPackage, State } from '@necropolis/core';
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

export interface ManifestRow {
  name: string;
  ecosystem: 'pypi' | 'npm';
  pinnedVersion: string;
  state: State;
  lastRelease: string;
  signals: string;
  advisories: number;
  successor?: { name: string; source_url: string };
}

/** Sort key per column, in `COLUMNS` order. */
const COLUMN_KEYS: readonly (keyof ManifestRow)[] = [
  'name',
  'ecosystem',
  'pinnedVersion',
  'state',
  'lastRelease',
  'signals',
  'advisories',
  'successor',
];

function toRow(pkg: ScoredPackage): ManifestRow {
  return {
    name: pkg.entry.name,
    ecosystem: pkg.entry.ecosystem,
    pinnedVersion: pkg.entry.pinnedVersion ?? '—',
    state: pkg.state,
    lastRelease: lastRelease(pkg),
    signals: signals(pkg),
    advisories: pkg.advisoryCount,
    ...(pkg.successor
      ? { successor: { name: pkg.successor.name, source_url: pkg.successor.source_url } }
      : {}),
  };
}

function sortValue(row: ManifestRow, key: keyof ManifestRow): string | number | undefined {
  const v = row[key];
  return typeof v === 'object' ? v.name : v;
}

/**
 * Return a new array ordered by `key`. Stable: ties keep their input order (the Scene order).
 * Rows without a value (no successor) come last in both directions. Rows are never copied or changed.
 */
export function sortRows(
  rows: ManifestRow[],
  key: keyof ManifestRow,
  direction: 'asc' | 'desc' = 'asc',
): ManifestRow[] {
  const sign = direction === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const x = sortValue(a.row, key);
      const y = sortValue(b.row, key);
      if (x === undefined || y === undefined) {
        if (x === y) return a.index - b.index;
        return x === undefined ? 1 : -1;
      }
      const c = x < y ? -1 : x > y ? 1 : 0;
      return c !== 0 ? c * sign : a.index - b.index;
    })
    .map((e) => e.row);
}

/** Build the Manifest table: a full equivalent of the scene. */
export function renderTable(
  result: AuditResult,
  onOpen?: (pkg: ScoredPackage, opener: HTMLElement) => void,
): HTMLTableElement {
  const table = el('table', { id: 'manifest' });
  table.appendChild(el('caption', {}, 'Manifest'));

  const headRow = el('tr');
  const body = el('tbody');
  const rowNodes = new Map<ManifestRow, HTMLTableRowElement>();
  const sceneRows: ManifestRow[] = [];
  const headers: HTMLTableCellElement[] = [];
  let sorted: { index: number; direction: 'asc' | 'desc' } | undefined;

  function applySort(): void {
    const order = sorted
      ? sortRows(sceneRows, COLUMN_KEYS[sorted.index]!, sorted.direction)
      : sceneRows;
    body.append(...order.map((r) => rowNodes.get(r)!));
    headers.forEach((th, i) => {
      if (sorted && sorted.index === i) {
        th.setAttribute('aria-sort', sorted.direction === 'asc' ? 'ascending' : 'descending');
      } else {
        th.removeAttribute('aria-sort');
      }
    });
  }

  COLUMNS.forEach((name, index) => {
    const th = el('th', { scope: 'col' });
    const button = el('button', { type: 'button', class: 'sort-button' }, name);
    // Click cycles ascending, descending, then back to the Scene order.
    button.addEventListener('click', () => {
      if (!sorted || sorted.index !== index) sorted = { index, direction: 'asc' };
      else if (sorted.direction === 'asc') sorted = { index, direction: 'desc' };
      else sorted = undefined;
      applySort();
    });
    th.appendChild(button);
    headers.push(th);
    headRow.appendChild(th);
  });
  table.appendChild(el('thead')).appendChild(headRow);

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
    const model = toRow(pkg);
    sceneRows.push(model);
    rowNodes.set(model, row);
    body.appendChild(row);
  }
  table.appendChild(body);
  return table;
}
