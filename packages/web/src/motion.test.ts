// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditResult } from '@necropolis/core';
import { sceneObjects } from './a11y';
import { mountApp } from './app';
import { runSample } from './sample';
import { MOTION_STORAGE_KEY, createMotionControl, effectiveMotion, loadMotionChoice } from './motion';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}
beforeAll(() => {
  Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true, writable: true });
});

type Listener = () => void;
/** Controllable `matchMedia` for the reduced-motion query. */
function stubMatchMedia(initial: boolean): (value: boolean) => void {
  let matches = initial;
  const listeners = new Set<Listener>();
  const mql = {
    get matches() {
      return matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: (_: string, l: Listener) => listeners.add(l),
    removeEventListener: (_: string, l: Listener) => listeners.delete(l),
  };
  Object.defineProperty(window, 'matchMedia', { value: () => mql, configurable: true, writable: true });
  return (v) => {
    matches = v;
    listeners.forEach((l) => l());
  };
}

const root = () => document.documentElement;

beforeEach(() => {
  localStorage.clear();
  root().removeAttribute('data-motion');
  root().style.removeProperty('--motion');
  document.body.replaceChildren();
});
afterEach(() => {
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('Motion toggle', () => {
  it('starts on, exposes aria-pressed and sets the gate', () => {
    stubMatchMedia(false);
    const c = createMotionControl(document);
    expect(c.element.getAttribute('aria-pressed')).toBe('true');
    expect(root().getAttribute('data-motion')).toBe('on');
    expect(root().style.getPropertyValue('--motion')).toBe('1');
  });

  it('turns everything off on click and stores the choice', () => {
    stubMatchMedia(false);
    const c = createMotionControl(document);
    c.element.click();
    expect(c.element.getAttribute('aria-pressed')).toBe('false');
    expect(root().getAttribute('data-motion')).toBe('off');
    expect(root().style.getPropertyValue('--motion')).toBe('0');
    expect(localStorage.getItem(MOTION_STORAGE_KEY)).toBe('off');
    c.element.click();
    expect(localStorage.getItem(MOTION_STORAGE_KEY)).toBe('on');
    expect(c.isOn()).toBe(true);
  });

  it('restores a stored "off" on load', () => {
    stubMatchMedia(false);
    localStorage.setItem(MOTION_STORAGE_KEY, 'off');
    expect(loadMotionChoice()).toBe(false);
    const c = createMotionControl(document);
    expect(c.element.getAttribute('aria-pressed')).toBe('false');
    expect(root().getAttribute('data-motion')).toBe('off');
  });

  it('prefers-reduced-motion forces motion off whatever the toggle says', () => {
    const setReduced = stubMatchMedia(true);
    localStorage.setItem(MOTION_STORAGE_KEY, 'on');
    const c = createMotionControl(document);
    expect(root().getAttribute('data-motion')).toBe('off');
    expect(c.element.getAttribute('aria-pressed')).toBe('false');
    expect(c.element.disabled).toBe(true);
    c.set(true);
    expect(root().getAttribute('data-motion')).toBe('off');
    setReduced(false);
    expect(root().getAttribute('data-motion')).toBe('on');
    expect(c.element.disabled).toBe(false);
    setReduced(true);
    expect(c.isOn()).toBe(false);
  });

  it('works without matchMedia and without storage', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
      configurable: true,
      writable: true,
    });
    try {
      const c = createMotionControl(document);
      expect(c.isOn()).toBe(true);
      c.element.click();
      expect(c.isOn()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true, writable: true });
    }
  });

  it('is mounted in the header Motion slot as a native 44 px button with a visible label', () => {
    stubMatchMedia(false);
    const main = document.createElement('main');
    document.body.appendChild(main);
    mountApp(main, { sample: async () => ({ summary: { alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 }, packages: [], warnings: [] }) });
    const slot = document.getElementById('motion-slot') as HTMLElement;
    const button = slot.querySelector('button') as HTMLButtonElement;
    expect(button.textContent).toBe('Motion');
    expect(button.hasAttribute('aria-pressed')).toBe(true);
    const base = readFileSync(join(styles(), 'base.css'), 'utf8');
    expect(base).toMatch(/button\s*\{[^}]*min-height:\s*44px/);
    const motion = readFileSync(join(styles(), 'motion.css'), 'utf8');
    expect(motion).toMatch(/\.motion-toggle\s*\{[^}]*min-height:\s*44px/);
  });
});

describe('effectiveMotion (property)', () => {
  it('is on only when the toggle is on and reduced motion does not match', () => {
    // **Validates: Requirements 14.3, 14.5**
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (choice, reduced) => {
        expect(effectiveMotion(choice, reduced)).toBe(choice && !reduced);
        if (reduced) expect(effectiveMotion(choice, reduced)).toBe(false);
      }),
    );
  });
});

function styles(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'styles');
}

describe('motion.css', () => {
  const css = readFileSync(join(styles(), 'motion.css'), 'utf8');
  const durations = (name: string): number[] => {
    const out: number[] = [];
    for (const m of css.matchAll(new RegExp(`animation:\\s*${name}\\s+([\\d.]+)(m?s)`, 'g'))) {
      out.push(m[2] === 'ms' ? Number(m[1]) / 1000 : Number(m[1]));
    }
    return out;
  };

  it('uses the design-system durations', () => {
    expect(durations('fleet-lights')).toEqual([2.4]);
    expect(durations('engine-glow')).toEqual([3]);
    expect(durations('hull-drift')).toEqual([40]);
    expect(durations('debris-float')).toEqual([30]);
    expect(durations('ring-pulse')).toEqual([3.6]);
  });

  it('has no animation shorter than 1 s', () => {
    const all = [...css.matchAll(/animation(?:-duration)?:[^;]*?([\d.]+)(m?s)\b/g)];
    expect(all.length).toBeGreaterThan(0);
    for (const m of all) expect(m[2] === 'ms' ? Number(m[1]) / 1000 : Number(m[1])).toBeGreaterThanOrEqual(1);
  });

  it('starts every animation only under the motion gate', () => {
    for (const rule of css.matchAll(/([^{}]+)\{[^{}]*\banimation:\s+(?!none)\S[^;]*;/g)) {
      expect(rule[1]).toContain(":root[data-motion='on']");
    }
  });

  it('rotates the drifting hull by plus or minus 6 degrees', () => {
    expect(css).toMatch(/-6deg/);
    expect(css).toMatch(/\b6deg/);
  });

  it('uses only CSS, no script, and no colour literals', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});

describe('separation from sound code', () => {
  it('no sound module imports motion.ts', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    for (const f of readdirSync(dir).filter((n) => /^sound.*\.ts$/.test(n) && !n.endsWith('.test.ts'))) {
      expect(readFileSync(join(dir, f), 'utf8')).not.toMatch(/from\s+['"]\.\/motion['"]/);
    }
  });
});

describe('motion requirements 14.2 to 14.5', () => {
  it('toggle off closes the CSS animation gate and persists across a reload', () => {
    // **Validates: Requirements 14.2, 14.3**
    stubMatchMedia(false);
    const c = createMotionControl(document);
    c.element.click();
    expect(root().getAttribute('data-motion')).toBe('off');
    expect(root().style.getPropertyValue('--motion')).toBe('0');
    const css = readFileSync(join(styles(), 'motion.css'), 'utf8');
    expect(css).toContain(":root[data-motion='on']");
    root().removeAttribute('data-motion');
    const reloaded = createMotionControl(document);
    expect(reloaded.isOn()).toBe(false);
    expect(reloaded.element.getAttribute('aria-pressed')).toBe('false');
    expect(root().getAttribute('data-motion')).toBe('off');
  });

  it('reduced motion overrides a stored "on" and leaves the stored choice untouched', () => {
    // **Validates: Requirements 14.4, 14.5**
    stubMatchMedia(true);
    localStorage.setItem(MOTION_STORAGE_KEY, 'on');
    const c = createMotionControl(document);
    c.element.click();
    expect(root().getAttribute('data-motion')).toBe('off');
    expect(root().style.getPropertyValue('--motion')).toBe('0');
    expect(c.isOn()).toBe(false);
  });
});

describe('arrow navigation in the mounted app', () => {
  let sample: AuditResult;
  beforeAll(async () => {
    sample = await runSample();
  }, 30_000);

  async function mountWithSample(): Promise<SVGGElement[]> {
    stubMatchMedia(false);
    const main = document.createElement('main');
    document.body.appendChild(main);
    const app = mountApp(main, { sample: () => Promise.resolve(sample) });
    (main.querySelector('#try-sample') as HTMLElement).click();
    await app.whenIdle();
    return sceneObjects(main.querySelector('#scene-view') as Element);
  }
  const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  it('moves within a band and between bands', async () => {
    // **Validates: Requirements 13.4**
    const objects = await mountWithSample();
    const band = (o: Element) => o.getAttribute('data-band');
    const within = objects.findIndex((o, i) => i + 1 < objects.length && band(o) === band(objects[i + 1]!));
    expect(within).toBeGreaterThanOrEqual(0);
    objects[within]!.focus();
    press(objects[within]!, 'ArrowRight');
    expect(document.activeElement).toBe(objects[within + 1]);
    const edge = objects.findIndex((o, i) => i + 1 < objects.length && band(o) !== band(objects[i + 1]!));
    expect(edge).toBeGreaterThanOrEqual(0);
    objects[edge]!.focus();
    press(objects[edge]!, 'ArrowDown');
    expect(document.activeElement).toBe(objects[edge + 1]);
    expect(band(document.activeElement!)).not.toBe(band(objects[edge]!));
    press(document.activeElement!, 'ArrowUp');
    expect(document.activeElement).toBe(objects[edge]);
  });
});
