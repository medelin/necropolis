// SPDX-License-Identifier: AGPL-3.0-only

import { el } from './dom';

export type ViewName = 'scene' | 'manifest';

/** `localStorage` key holding the chosen view. */
export const VIEW_STORAGE_KEY = 'necropolis:view';

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The stored view choice; "scene" when nothing valid is stored or storage is unavailable. */
export function loadView(): ViewName {
  try {
    return storage()?.getItem(VIEW_STORAGE_KEY) === 'manifest' ? 'manifest' : 'scene';
  } catch {
    return 'scene';
  }
}

function saveView(view: ViewName): void {
  try {
    storage()?.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // Storage may be full or blocked; the choice then lasts for this page only.
  }
}

export interface ViewToggle {
  element: HTMLElement;
  get(): ViewName;
  /** Show one view and hide the other; stores the choice. Never runs an audit. */
  set(view: ViewName): void;
}

/**
 * The View_Toggle: two buttons, "Scene" and "Manifest", each with `aria-pressed` (the pressed one is
 * the current view). The initial view comes from `localStorage`.
 */
export function createViewToggle(sceneView: HTMLElement, manifestView: HTMLElement): ViewToggle {
  const sceneButton = el('button', { type: 'button', id: 'view-scene' }, 'Scene');
  const manifestButton = el('button', { type: 'button', id: 'view-manifest' }, 'Manifest');
  const element = el('div', { id: 'view-toggle', class: 'view-toggle', role: 'group', 'aria-label': 'View' });
  element.append(sceneButton, manifestButton);

  let current: ViewName = loadView();
  function apply(): void {
    sceneView.hidden = current !== 'scene';
    manifestView.hidden = current !== 'manifest';
    sceneButton.setAttribute('aria-pressed', String(current === 'scene'));
    manifestButton.setAttribute('aria-pressed', String(current === 'manifest'));
  }
  function set(view: ViewName): void {
    current = view;
    apply();
    saveView(view);
  }
  sceneButton.addEventListener('click', () => set('scene'));
  manifestButton.addEventListener('click', () => set('manifest'));
  apply();
  return { element, get: () => current, set };
}
