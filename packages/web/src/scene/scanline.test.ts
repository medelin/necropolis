// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCAN_LINE_MS, playScanLine } from './scanline';
import { svgEl } from '../dom';

function makeSvg(): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 1600 900' });
  document.body.appendChild(svg);
  return svg;
}

function setReduced(matches: boolean): void {
  vi.stubGlobal('matchMedia', undefined);
  window.matchMedia = ((query: string) => ({
    matches: matches && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  document.documentElement.removeAttribute('data-motion');
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('scan line', () => {
  it('plays once while motion is on and removes itself after the sweep', () => {
    vi.useFakeTimers();
    setReduced(false);
    document.documentElement.setAttribute('data-motion', 'on');
    const svg = makeSvg();
    const line = playScanLine(svg);
    expect(line).toBeDefined();
    expect(svg.querySelectorAll('.scan-line')).toHaveLength(1);
    expect(line?.getAttribute('aria-hidden')).toBe('true');
    vi.advanceTimersByTime(SCAN_LINE_MS + 600);
    expect(svg.querySelectorAll('.scan-line')).toHaveLength(0);
  });

  it('is absent while the Motion toggle is off', () => {
    setReduced(false);
    document.documentElement.setAttribute('data-motion', 'off');
    const svg = makeSvg();
    expect(playScanLine(svg)).toBeUndefined();
    expect(svg.querySelector('.scan-line')).toBeNull();
  });

  it('is absent under prefers-reduced-motion even if the gate says on', () => {
    setReduced(true);
    document.documentElement.setAttribute('data-motion', 'on');
    const svg = makeSvg();
    expect(playScanLine(svg)).toBeUndefined();
    expect(svg.querySelector('.scan-line')).toBeNull();
  });

  it('is a single 2.5 s sweep gated by data-motion in the CSS', () => {
    const css = readFileSync(resolve(__dirname, '../../styles/motion.css'), 'utf8');
    expect(SCAN_LINE_MS).toBe(2500);
    expect(css).toMatch(/:root\[data-motion='on'\] \.scan-line\s*\{[^}]*2\.5s linear 1 forwards/);
    expect(css).toMatch(/prefers-reduced-motion[\s\S]*\.scan-line/);
  });
});
