// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AuditResult } from '@necropolis/core';
import { accessibleName, announce, findUnnamedControls, nextObject, sceneObjects } from './a11y';
import { mountApp } from './app';
import { runSample } from './sample';
import { buildScene } from './scene/scene';
import { layout } from './scene/layout';
import { createSummaryRegion, summaryText } from './summary';
import { describe as describePkg } from './wording';

const here = dirname(fileURLToPath(import.meta.url));
const styles = join(here, '..', 'styles');
const css = (name: string): string => readFileSync(join(styles, name), 'utf8');

let sample: AuditResult;
beforeAll(async () => {
  sample = await runSample();
}, 30_000);

afterEach(() => {
  document.body.replaceChildren();
});

function press(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function mountScene(): { svg: SVGSVGElement; objects: SVGGElement[] } {
  const svg = buildScene(sample, 'wide');
  document.body.appendChild(svg);
  return { svg, objects: sceneObjects(svg) };
}

describe('arrow-key navigation', () => {
  it('moves focus to the adjacent object and back', () => {
    const { objects } = mountScene();
    objects[0]!.focus();
    const forward = press(objects[0]!, 'ArrowRight');
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(objects[1]);
    press(objects[1]!, 'ArrowDown');
    expect(document.activeElement).toBe(objects[2]);
    press(objects[2]!, 'ArrowLeft');
    expect(document.activeElement).toBe(objects[1]);
    press(objects[1]!, 'ArrowUp');
    expect(document.activeElement).toBe(objects[0]);
  });

  it('crosses to the next band at the band edge and skips empty bands', () => {
    const { objects } = mountScene();
    const bandOf = (o: Element) => o.getAttribute('data-band');
    const edge = objects.findIndex((o, i) => i + 1 < objects.length && bandOf(o) !== bandOf(objects[i + 1]!));
    expect(edge).toBeGreaterThanOrEqual(0);
    objects[edge]!.focus();
    press(objects[edge]!, 'ArrowRight');
    expect(document.activeElement).toBe(objects[edge + 1]);
    expect(bandOf(document.activeElement!)).not.toBe(bandOf(objects[edge]!));
    press(objects[edge + 1]!, 'ArrowLeft');
    expect(document.activeElement).toBe(objects[edge]);
  });

  it('keeps focus on the first and last object at the ends of the scene', () => {
    const { objects } = mountScene();
    const last = objects[objects.length - 1]!;
    objects[0]!.focus();
    press(objects[0]!, 'ArrowLeft');
    expect(document.activeElement).toBe(objects[0]);
    last.focus();
    press(last, 'ArrowRight');
    expect(document.activeElement).toBe(last);
  });

  it('ignores other keys and modified arrows', () => {
    const { objects } = mountScene();
    objects[0]!.focus();
    expect(press(objects[0]!, 'a').defaultPrevented).toBe(false);
    expect(press(objects[0]!, 'ArrowRight', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(objects[0]);
    expect(nextObject(objects, objects[0]!, 'Tab')).toBeUndefined();
  });
});

describe('names and labels', () => {
  it('gives every scene object the aria-label from describe()', () => {
    const { objects } = mountScene();
    expect(objects.length).toBe(sample.packages.length);
    const labels = new Set(objects.map((o) => o.getAttribute('aria-label')));
    for (const pkg of sample.packages) expect(labels.has(describePkg(pkg))).toBe(true);
  });

  it('leaves no control of the mounted page without a name, and the How it works link is in the header', async () => {
    const root = document.createElement('main');
    document.body.appendChild(root);
    const app = mountApp(root, { sample: () => Promise.resolve(sample) });
    (root.querySelector('#try-sample') as HTMLElement).click();
    await app.whenIdle();
    expect(findUnnamedControls(document.body)).toEqual([]);
    expect(root.querySelector('summary')).not.toBeNull();
    expect(root.querySelector('a.explainer-link')?.textContent).toBe('How it works');
    expect(root.querySelector('#header-controls a.explainer-link')).not.toBeNull();
  });

  it('computes names from aria-label, label[for], text and title, and reports empty ones', () => {
    document.body.replaceChildren();
    const box = document.createElement('div');
    const label = document.createElement('label');
    label.htmlFor = 'f';
    label.textContent = 'File';
    const input = document.createElement('input');
    input.id = 'f';
    const named = document.createElement('button');
    named.setAttribute('aria-label', 'Close');
    const titled = document.createElement('button');
    titled.title = 'Titled';
    const bare = document.createElement('button');
    box.append(label, input, named, titled, bare);
    document.body.appendChild(box);
    expect(accessibleName(input)).toBe('File');
    expect(accessibleName(named)).toBe('Close');
    expect(accessibleName(titled)).toBe('Titled');
    expect(findUnnamedControls(box)).toEqual([bare]);
  });
});

describe('live region', () => {
  it('announce replaces the text, also for an identical message', () => {
    const region = document.createElement('p');
    announce(region, 'one');
    expect(region.textContent).toBe('one');
    const before = region.firstChild;
    announce(region, 'one');
    expect(region.textContent).toBe('one');
    expect(region.firstChild).not.toBe(before);
  });

  it('the summary region is a polite live region that receives the scan announcement', () => {
    const summary = createSummaryRegion(document);
    expect(summary.element.getAttribute('role')).toBe('status');
    expect(summary.element.getAttribute('aria-live')).toBe('polite');
    summary.update(sample);
    expect(summary.element.textContent).toBe(summaryText(sample.summary));
  });

  it('the scan-in-progress status is a live region', async () => {
    const root = document.createElement('main');
    document.body.appendChild(root);
    mountApp(root, { sample: () => Promise.resolve(sample) });
    expect(root.querySelector('#scan-status')?.getAttribute('role')).toBe('status');
  });
});

describe('focus ring styles', () => {
  const a11y = css('a11y.css');

  it('draws a 3 px --running ring on every kind of interactive element', () => {
    expect(a11y).toMatch(/outline:\s*3px solid var\(--running\)/);
    for (const sel of ['a[href]:focus-visible', 'button:focus-visible', 'input:focus-visible', 'textarea:focus-visible', 'summary:focus-visible', '.explainer-link:focus-visible', '.explainer > summary:focus-visible', '[tabindex]:not([tabindex=\'-1\']):focus-visible']) {
      expect(a11y).toContain(sel);
    }
    expect(a11y).toMatch(/\.scene-object:focus-visible \.hit\s*\{[^}]*stroke:\s*var\(--running\)[^}]*stroke-width:\s*3/);
  });

  it('is imported by main.ts and uses only tokens for colour', () => {
    expect(readFileSync(join(here, 'main.ts'), 'utf8')).toContain("'../styles/a11y.css'");
    expect(a11y).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe('390 px view (Requirement 10)', () => {
  it('the narrow layout is 390 units wide and keeps every object inside it', () => {
    const model = layout(sample, 'narrow');
    expect(model.width).toBe(390);
    for (const band of model.bands) {
      for (const o of band.objects) {
        expect(o.x - 22).toBeGreaterThanOrEqual(0);
        expect(o.x + 22).toBeLessThanOrEqual(390);
        expect(o.y - 22).toBeGreaterThanOrEqual(0);
        expect(o.y + 22).toBeLessThanOrEqual(model.height);
      }
    }
  });

  it('header controls wrap and stay reachable: the small-screen rules and the 44 px targets are in place', () => {
    const layoutCss = css('layout.css');
    const mobile = layoutCss.slice(layoutCss.indexOf('@media (max-width: 640px)'));
    expect(mobile).toMatch(/\.header-controls\s*\{[^}]*flex-basis:\s*100%/);
    expect(layoutCss).toMatch(/\.header-controls\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(css('base.css')).toMatch(/header\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(css('explainer.css')).toMatch(/\.explainer-link\s*\{[^}]*min-height:\s*44px/);
    expect(css('explainer.css')).toMatch(/\.explainer\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });

  it('no stylesheet fixes a width or min-width wider than 390 px', () => {
    for (const file of readdirSync(styles).filter((f) => f.endsWith('.css'))) {
      const source = css(file);
      // Rules inside a min-width media query do not apply at 390 px.
      const withoutWide = source.replace(/@media \(min-width[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
      for (const m of withoutWide.matchAll(/(?<![-\w])(?:min-)?width:\s*(\d+(?:\.\d+)?)px/g)) {
        expect(Number(m[1]), `${file}: ${m[0]}`).toBeLessThanOrEqual(390);
      }
    }
  });
});
