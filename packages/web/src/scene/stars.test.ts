// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STAR_SEED, buildStars, starLayers } from './stars';

describe('star layers', () => {
  it('gives the same positions for the same seed', () => {
    expect(starLayers(1600, 900, 'wide', STAR_SEED)).toEqual(starLayers(1600, 900, 'wide', STAR_SEED));
    expect(starLayers(1600, 900, 'wide', 1)).not.toEqual(starLayers(1600, 900, 'wide', 2));
  });

  it('builds three layers inside the viewBox, identical on every render', () => {
    const a = buildStars(1600, 900, 'wide');
    const b = buildStars(1600, 900, 'wide');
    expect(a.querySelectorAll('.star-layer')).toHaveLength(3);
    expect(a.getAttribute('aria-hidden')).toBe('true');
    expect(a.outerHTML).toBe(b.outerHTML);
    for (const layer of starLayers(1600, 900, 'wide')) {
      for (const s of layer) {
        expect(s.cx).toBeGreaterThanOrEqual(0);
        expect(s.cx).toBeLessThanOrEqual(1600);
        expect(s.cy).toBeLessThanOrEqual(900);
      }
    }
  });

  it('animates with a 120 s cycle only under the motion gate', () => {
    const css = readFileSync(resolve(__dirname, '../../styles/motion.css'), 'utf8');
    expect(css).toMatch(/:root\[data-motion='on'\] \.stars\s*\{[^}]*120s/);
    expect(css).toMatch(/prefers-reduced-motion[\s\S]*\.stars/);
  });
});
