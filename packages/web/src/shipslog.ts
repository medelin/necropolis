// SPDX-License-Identifier: AGPL-3.0-only

import type { EvidenceItem, ScoredPackage } from '@necropolis/core';
import { el, safeLink, text } from './dom';

/** Class on `<html>` while a Ship's log is open; styles/shipslog.css reserves room for the panel with it. */
export const OPEN_CLASS = 'shipslog-open';

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex="0"]';

/** Observed-at time for display: the UTC date and time when it parses, the text as given otherwise. */
function observedAt(value: string): string {
  const t = Date.parse(value);
  if (Number.isNaN(t)) return value;
  return new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function evidenceItem(item: EvidenceItem): HTMLLIElement {
  const li = el('li', { class: 'evidence-item' });
  li.appendChild(el('p', { class: 'evidence-fact' }, item.fact));
  const meta = el('p', { class: 'evidence-meta' });
  meta.appendChild(safeLink('Source', item.source_url));
  meta.appendChild(text(' · Observed '));
  meta.appendChild(el('time', {}, observedAt(item.observed_at)));
  li.appendChild(meta);
  return li;
}

/** Anything that can hold focus: an HTML button or an SVG object group. */
export type Opener = Element & HTMLOrSVGElement;

interface Open {
  dialog: HTMLElement;
  opener: Opener;
  close(restoreFocus: boolean): void;
}

let current: Open | undefined;

/** Close the open Ship's log, if any, and return focus to its opener. */
export function closeShipsLog(): void {
  current?.close(true);
}

/**
 * Open the Ship's log for one package: a dialog listing every evidence item (fact, source link,
 * observed-at time), the epitaph exactly as core produced it, and the successor as a suggestion with
 * no replace action. Focus stays inside while it is open; Escape closes it and returns focus to
 * `opener`. Registry text goes through `el`/`text` and links through `safeLink` only.
 */
export function openShipsLog(pkg: ScoredPackage, opener: Opener): HTMLElement {
  current?.close(false);
  const doc = opener.ownerDocument;
  const titleId = 'shipslog-title';

  const dialog = el('div', {
    id: 'shipslog',
    class: 'shipslog',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    tabindex: '-1',
  });

  const head = el('div', { class: 'shipslog-head' });
  head.appendChild(el('h2', { id: titleId }, `Ship's log: ${pkg.entry.name}`));
  const closeButton = el('button', { type: 'button', class: 'shipslog-close' }, 'Close');
  head.appendChild(closeButton);
  dialog.appendChild(head);

  dialog.appendChild(el('p', { class: 'shipslog-state' }, `State: ${pkg.state}${pkg.contaminated ? ', contaminated' : ''}`));

  dialog.appendChild(el('h3', {}, 'Evidence'));
  if (pkg.evidence.length === 0) {
    dialog.appendChild(el('p', { class: 'evidence-none' }, 'No evidence recorded.'));
  } else {
    const list = el('ul', { class: 'evidence-list' });
    for (const item of pkg.evidence) list.appendChild(evidenceItem(item));
    dialog.appendChild(list);
  }

  dialog.appendChild(el('h3', {}, 'Epitaph'));
  dialog.appendChild(el('p', { class: 'epitaph' }, pkg.epitaph));

  if (pkg.successor) {
    dialog.appendChild(el('h3', {}, 'Suggested successor'));
    const p = el('p', { class: 'successor' });
    p.appendChild(safeLink(pkg.successor.name, pkg.successor.source_url));
    p.appendChild(text(' (a suggestion with a source; nothing is replaced for you)'));
    dialog.appendChild(p);
  }

  function focusables(): HTMLElement[] {
    return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = doc.activeElement;
    if (event.shiftKey && (active === first || active === dialog || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  function onFocusin(event: FocusEvent): void {
    if (event.target instanceof Node && !dialog.contains(event.target)) {
      (focusables()[0] ?? dialog).focus();
    }
  }

  function close(restoreFocus: boolean): void {
    if (current?.dialog !== dialog) return;
    current = undefined;
    doc.removeEventListener('keydown', onKeydown, true);
    doc.removeEventListener('focusin', onFocusin);
    doc.documentElement.classList.remove(OPEN_CLASS);
    dialog.remove();
    if (restoreFocus && opener.isConnected) opener.focus();
  }

  closeButton.addEventListener('click', () => close(true));
  doc.addEventListener('keydown', onKeydown, true);
  doc.addEventListener('focusin', onFocusin);
  current = { dialog, opener, close };

  doc.body.appendChild(dialog);
  doc.documentElement.classList.add(OPEN_CLASS);
  // Keep the selected object visible beside the panel (the page reserves room for it, see shipslog.css).
  if (typeof opener.scrollIntoView === 'function') opener.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  dialog.focus();
  return dialog;
}
