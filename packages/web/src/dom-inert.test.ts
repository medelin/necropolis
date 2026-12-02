// SPDX-License-Identifier: AGPL-3.0-only

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { el, svgEl, text } from './dom';
import { hostileText } from './test-gen-inert';

function tagCounts(root: Element): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const node of [root, ...Array.from(root.querySelectorAll('*'))]) {
    const key = node.namespaceURI + ':' + node.localName;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function onAttributes(root: Element): string[] {
  const found: string[] = [];
  for (const node of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const attr of Array.from(node.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) found.push(attr.name);
    }
  }
  return found;
}

/** A fixed structure that places the registry string in every text path of dom.ts. */
function render(value: string): HTMLElement {
  const root = el('div', { 'data-root': '1' });
  root.append(el('p', undefined, value));
  root.append(el('span', { title: 'fixed' }, value));
  const p = el('p');
  p.append(text(value));
  root.append(p);
  const svg = svgEl('svg', { viewBox: '0 0 10 10' });
  svg.append(svgEl('text', { x: '0', y: '0' }, value));
  svg.append(svgEl('title', undefined, value));
  root.append(svg);
  return root;
}

describe('Property 8: registry text is inert', () => {
  // **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6**
  it('shows hostile text literally and adds no elements or on* attributes', () => {
    const baseline = render('x');
    const baselineTags = tagCounts(baseline);
    fc.assert(
      fc.property(hostileText, (value) => {
        const root = render(value);
        expect(tagCounts(root)).toEqual(baselineTags);
        expect(onAttributes(root)).toEqual([]);
        const texts = [
          root.children[0]!.textContent,
          root.children[1]!.textContent,
          root.children[2]!.textContent,
          root.querySelector('text')!.textContent,
          root.querySelector('title')!.textContent,
        ];
        for (const t of texts) expect(t).toBe(value);
        expect(root.textContent).toBe(value.repeat(5));
      }),
      { numRuns: 200 },
    );
  });

  it('keeps the classic payload as text', () => {
    const payload = '<img src=x onerror=alert(1)>';
    const node = el('div', undefined, payload);
    expect(node.children.length).toBe(0);
    expect(node.textContent).toBe(payload);
    expect(text(payload).data).toBe(payload);
  });
});
