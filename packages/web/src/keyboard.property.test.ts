// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { AuditResult, State } from '@necropolis/core';
import { nextObject, sceneObjects } from './a11y';
import { layout } from './scene/layout';
import { buildScene } from './scene/scene';
import { pkg, result } from './scene/test-data';
import { closeShipsLog, openShipsLog } from './shipslog';

const STATES: State[] = ['alive', 'adrift', 'wreck', 'unknown'];

/** Arbitrary results: 0 to 60 uniquely named packages in any state, with or without advisories. */
const resultArb: fc.Arbitrary<AuditResult> = fc
  .array(
    fc.record({
      name: fc.stringMatching(/^[a-z][a-z0-9_.-]{0,15}$/),
      state: fc.constantFrom(...STATES),
      advisories: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 9 })),
    }),
    { maxLength: 60 },
  )
  .map((specs) => result(specs.map((s, i) => pkg(`${s.name}-${i}`, s.state, s.advisories))));

const variantArb = fc.constantFrom('wide' as const, 'narrow' as const);

function press(target: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** What Tab visits in a browser: elements with tabindex >= 0 (all 0 here), in document order. */
function tabStops(root: Element): Element[] {
  return Array.from(root.querySelectorAll('[tabindex]')).filter((e) => Number(e.getAttribute('tabindex')) >= 0);
}

afterEach(() => {
  closeShipsLog();
  document.body.replaceChildren();
});

describe('Property 6: keyboard completeness', () => {
  // **Validates: Requirements 11.1, 11.7, 13.1, 13.2, 13.4, 13.6**
  it('every object is a Tab stop in band order, opens with Enter and Space, Escape restores focus, arrows stay on objects', () => {
    fc.assert(
      fc.property(resultArb, variantArb, (res, variant) => {
        document.body.replaceChildren();
        closeShipsLog();
        const svg = buildScene(res, variant, openShipsLog);
        document.body.appendChild(svg);
        const objects = sceneObjects(svg);

        // Reachable by Tab, in band order (layout order: band by band).
        const expected = layout(res, variant).bands.flatMap((b) => b.objects.map((o) => o.pkg.entry.name));
        expect(objects.map((o) => o.getAttribute('data-package'))).toEqual(expected);
        expect(objects.length).toBe(res.packages.length);
        expect(tabStops(svg)).toEqual(objects);
        for (const o of objects) expect(o.getAttribute('role')).toBe('button');

        for (const o of objects) {
          for (const key of ['Enter', ' ']) {
            o.focus();
            expect(document.activeElement).toBe(o);
            press(o, key);
            const dialog = document.getElementById('shipslog');
            expect(dialog, `${key} opens the Ship's log`).not.toBeNull();
            expect(dialog!.contains(document.activeElement)).toBe(true);
            press(document.activeElement!, 'Escape');
            expect(document.getElementById('shipslog')).toBeNull();
            expect(document.activeElement).toBe(o);
          }

          // Arrow keys: focus moves to another object, or stays at the ends; never to a non-object.
          for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown']) {
            o.focus();
            const target = nextObject(objects, o, key);
            press(o, key);
            const active = document.activeElement!;
            expect(active.matches('g.scene-object[role="button"]')).toBe(true);
            expect(active).toBe(target ?? o);
          }
        }
      }),
      { numRuns: 25 },
    );
  }, 120_000);
});
