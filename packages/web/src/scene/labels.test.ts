// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node

import { describe, expect, it } from 'vitest';
import type { AuditResult } from '@necropolis/core';
import { runSample } from '../sample';
import { layout } from './layout';
import type { LayoutVariant } from './layout';
import { labelPlan, visibleLabelBoxes } from './shapes';

function boxesOf(result: AuditResult, variant: LayoutVariant) {
  const lay = layout(result, variant);
  const objects = lay.bands.flatMap((b) => b.objects);
  return { lay, objects, boxes: objects.flatMap((o) => visibleLabelBoxes(o.pkg, o).map((b) => ({ ...b, name: o.pkg.entry.name }))) };
}

describe('labels in the 30-package sample', () => {
  for (const variant of ['wide', 'narrow'] as const) {
    it(`no two visible labels overlap (${variant}) and every object keeps its name`, async () => {
      const result = await runSample();
      expect(result.packages.length).toBe(30);
      const { lay, objects, boxes } = boxesOf(result, variant);
      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        expect(a.left).toBeGreaterThanOrEqual(0);
        expect(a.right).toBeLessThanOrEqual(lay.width);
        expect(a.bottom).toBeLessThanOrEqual(lay.height);
        for (let j = i + 1; j < boxes.length; j++) {
          const b = boxes[j];
          const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          expect(overlap, `${a.name} / ${b.name}`).toBe(false);
        }
      }
      for (const o of objects) expect(labelPlan(o.pkg, o).some((l) => l.kind === 'name')).toBe(true);
    }, 60_000);
  }
});
