// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { config, safeRegistryUrl } from '@necropolis/core';
import { mountApp } from './app';
import { EXPLAINER_DEAD_SENTENCE, EXPLAINER_SOURCES } from './explainer';

function mount(): HTMLElement {
  window.location.hash = '';
  document.body.replaceChildren();
  const root = document.createElement('main');
  document.body.appendChild(root);
  mountApp(root);
  return root;
}

describe('How it works explainer (Requirement 20)', () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = mount();
  });

  it('is present before any scan, as real text outside the SVG', () => {
    const section = document.getElementById('how-it-works') as HTMLDetailsElement;
    expect(section.tagName).toBe('DETAILS');
    expect(section.querySelector('summary')?.textContent).toBe('How it works');
    expect(section.closest('svg')).toBeNull();
    expect(section.textContent).toContain('direct dependencies');
    expect(section.textContent).toContain('not uploaded anywhere');
  });

  it('links go through safeLink: href equals safeRegistryUrl, rel is noopener noreferrer', () => {
    const anchors = [...document.querySelectorAll<HTMLAnchorElement>('#how-it-works a')];
    expect(anchors.map((a) => a.textContent)).toEqual(EXPLAINER_SOURCES.map((s) => s.label));
    anchors.forEach((a, i) => {
      expect(a.getAttribute('href')).toBe(safeRegistryUrl(EXPLAINER_SOURCES[i].url));
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    });
  });

  it('thresholds in the text come from config', () => {
    const t = document.getElementById('how-it-works')!.textContent ?? '';
    expect(t).toContain(`released within ${config.ADRIFT_MONTHS} months`);
    expect(t).toContain(`${config.ADRIFT_MONTHS} months or more`);
    expect(t).toContain(`after ${config.WRECK_MONTHS} months or more of silence`);
    const src = readFileSync(join(__dirname, 'explainer.ts'), 'utf8');
    expect(src).not.toMatch(/\b(24|48)\b/);
  });

  it('does not mention the hook or deps-gate and keeps "dead" to the evidence rule', () => {
    const t = document.getElementById('how-it-works')!.textContent ?? '';
    expect(t).not.toMatch(/deps-gate|hook|kiro|mcp/i);
    expect(t).not.toMatch(/wreck\s*=\s*dead/i);
    expect(t.replace(EXPLAINER_DEAD_SENTENCE, '')).not.toMatch(/dead/i);
    expect(t).toContain('explicit');
  });

  it('header link opens the section and focuses its summary', () => {
    const link = document.querySelector<HTMLAnchorElement>('.explainer-link')!;
    expect(link.getAttribute('href')).toBe('#how-it-works');
    expect(link.closest('.header-controls')).not.toBeNull();
    link.click();
    const section = document.getElementById('how-it-works') as HTMLDetailsElement;
    expect(section.open).toBe(true);
    expect(document.activeElement).toBe(section.querySelector('summary'));
  });

  it('opens on the #how-it-works fragment at first load', () => {
    window.location.hash = '#how-it-works';
    document.body.replaceChildren();
    const r = document.createElement('main');
    document.body.appendChild(r);
    mountApp(r);
    expect((document.getElementById('how-it-works') as HTMLDetailsElement).open).toBe(true);
    window.location.hash = '';
    expect(root).toBeDefined();
  });
});
