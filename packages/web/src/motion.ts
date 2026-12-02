// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Motion_Control (Requirement 14). The Motion toggle and `prefers-reduced-motion: reduce` decide
 * whether CSS animations run. The effective state is written to the document root as
 * `data-motion="on|off"` and as the `--motion` custom property (1 or 0); `styles/motion.css` starts
 * its animations only under `data-motion="on"`. With motion off no animation exists, so every object
 * shows its final (static) state at once.
 *
 * This module is not imported by sound code.
 */

import { el } from './dom';

/** `localStorage` key holding the Motion toggle choice ("on" or "off"). */
export const MOTION_STORAGE_KEY = 'necropolis:motion';

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The stored choice; motion is on unless "off" is stored (or storage is unavailable). */
export function loadMotionChoice(): boolean {
  try {
    return storage()?.getItem(MOTION_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function saveMotionChoice(on: boolean): void {
  try {
    storage()?.setItem(MOTION_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Storage may be full or blocked; the choice then lasts for this page only.
  }
}

/** Effective state: reduced motion wins over the toggle. */
export function effectiveMotion(choice: boolean, reduced: boolean): boolean {
  return choice && !reduced;
}

export interface MotionControl {
  element: HTMLButtonElement;
  /** Effective state (toggle and media query combined). */
  isOn(): boolean;
  /** Set the toggle choice; stores it. Has no visible effect while reduced motion matches. */
  set(on: boolean): void;
}

/**
 * Build the Motion toggle (a native button with `aria-pressed`, pressed = the toggle is on) and apply
 * the effective state to `doc.documentElement`. While `prefers-reduced-motion: reduce` matches, the
 * button shows not pressed, is disabled and explains why; the stored choice is kept.
 */
export function createMotionControl(doc: Document = document): MotionControl {
  const win = doc.defaultView;
  const query = typeof win?.matchMedia === 'function' ? win.matchMedia(REDUCED_QUERY) : undefined;
  const button = el('button', { type: 'button', id: 'motion-toggle', class: 'motion-toggle' }, 'Motion');
  let choice = loadMotionChoice();

  const reduced = (): boolean => query?.matches === true;

  function apply(): void {
    const on = effectiveMotion(choice, reduced());
    const root = doc.documentElement;
    root.setAttribute('data-motion', on ? 'on' : 'off');
    root.style.setProperty('--motion', on ? '1' : '0');
    button.setAttribute('aria-pressed', String(on));
    button.disabled = reduced();
    if (reduced()) button.setAttribute('title', 'Motion is off because your system asks for reduced motion.');
    else button.removeAttribute('title');
  }

  function set(on: boolean): void {
    choice = on;
    saveMotionChoice(on);
    apply();
  }

  button.addEventListener('click', () => set(!choice));
  query?.addEventListener?.('change', apply);
  apply();
  return { element: button, isOn: () => effectiveMotion(choice, reduced()), set };
}
