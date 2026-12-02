// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Focus management and announcements (Requirements 13.3 to 13.6, 13.9).
 *
 * - `installSceneKeyboard` adds arrow-key navigation to a scene SVG. The objects are in DOM order,
 *   band by band, so the next object in that order is the adjacent object in the band, or the first
 *   object of the next band at a band edge. Right and Down go forward, Left and Up go back. Focus
 *   stays on the first or last object at the ends of the scene.
 * - `announce` writes a message into a live region.
 * - `accessibleName` and `findUnnamedControls` check that every control has a name.
 *
 * Only DOM properties are used; registry text is never turned into markup here.
 */

/** Selector of the scene objects, in tab order. */
export const SCENE_OBJECT_SELECTOR = 'g.scene-object[role="button"]';

const FORWARD = new Set(['ArrowRight', 'ArrowDown']);
const BACKWARD = new Set(['ArrowLeft', 'ArrowUp']);

/** The scene objects of a scene, band by band. */
export function sceneObjects(scene: Element): SVGGElement[] {
  return Array.from(scene.querySelectorAll<SVGGElement>(SCENE_OBJECT_SELECTOR));
}

/**
 * The object that arrow key `key` moves to from `current`, or `undefined` when the key is not an
 * arrow key or there is no further object in that direction.
 */
export function nextObject(objects: readonly SVGGElement[], current: Element, key: string): SVGGElement | undefined {
  const index = objects.indexOf(current as SVGGElement);
  if (index < 0) return undefined;
  if (FORWARD.has(key)) return objects[index + 1];
  if (BACKWARD.has(key)) return objects[index - 1];
  return undefined;
}

/** Make arrow keys move focus between the objects of `scene`. One delegated listener on the SVG. */
export function installSceneKeyboard(scene: SVGSVGElement): void {
  scene.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!FORWARD.has(event.key) && !BACKWARD.has(event.key)) return;
    const current = event.target as Element | null;
    if (!current || !current.matches?.(SCENE_OBJECT_SELECTOR)) return;
    // Arrow keys always belong to the scene here, so the page does not scroll.
    event.preventDefault();
    nextObject(sceneObjects(scene), current, event.key)?.focus();
  });
}

/**
 * Put `message` into a live region. The region is emptied first so that an identical message
 * (a second scan with the same counts) is still a change that assistive technology announces.
 */
export function announce(region: Element, message: string): void {
  region.textContent = '';
  region.textContent = message;
}

function textOf(node: Element | null): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Accessible name of a control, following the order of the accessible-name computation that matters here. */
export function accessibleName(control: Element): string {
  const label = control.getAttribute('aria-label')?.trim();
  if (label) return label;

  const labelledBy = control.getAttribute('aria-labelledby');
  if (labelledBy) {
    const doc = control.ownerDocument;
    const joined = labelledBy
      .split(/\s+/)
      .map((id) => textOf(doc.getElementById(id)))
      .filter(Boolean)
      .join(' ');
    if (joined) return joined;
  }

  const id = control.getAttribute('id');
  if (id) {
    for (const l of Array.from(control.ownerDocument.querySelectorAll('label'))) {
      if (l.getAttribute('for') === id && textOf(l)) return textOf(l);
    }
  }
  const wrapping = control.closest('label');
  if (wrapping && textOf(wrapping)) return textOf(wrapping);

  const own = textOf(control);
  if (own) return own;

  const title = control.getAttribute('title')?.trim();
  return title ?? '';
}

/** Every control the page offers. */
const CONTROL_SELECTOR = 'a[href], button, input:not([type="hidden"]), textarea, select, summary, [role="button"]';

/** Controls under `root` that have neither a visible label nor an accessible name. */
export function findUnnamedControls(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll(CONTROL_SELECTOR)).filter((c) => accessibleName(c) === '');
}
