// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { safeLink } from './dom.js';
import { expectLinkOutcome, hostileUrl } from './test-gen-links.js';

describe('safeLink', () => {
  it('turns https://example.org/a into an anchor', () => {
    const node = safeLink('docs', 'https://example.org/a');
    expect(node).toBeInstanceOf(HTMLAnchorElement);
    const a = node as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('https://example.org/a');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.textContent).toBe('docs');
  });

  it.each([
    undefined,
    'javascript:alert(1)',
    'data:text/html,x',
    'file:///etc/passwd',
    '//evil.example/x',
    '/relative',
    'https://a.b/c d',
  ])('renders %j as plain text', (url) => {
    const node = safeLink('label', url);
    expect(node).toBeInstanceOf(Text);
    expect((node as Text).data).toBe('label');
  });

  // Feature: orbit-scene, Property 7: Link safety
  // **Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9**
  it('Property 7: anchors carry the canonical safe href and rel, everything else is text', () => {
    fc.assert(
      fc.property(hostileUrl, fc.string(), (url, label) => {
        expectLinkOutcome(safeLink(label, url), label, url);
      }),
      { numRuns: 200 },
    );
  });
});
