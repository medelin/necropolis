// SPDX-License-Identifier: AGPL-3.0-only
// Shared generators and assertions for Property 7 (link safety). Test-only.
import fc from 'fast-check';
import { expect } from 'vitest';
import { safeRegistryUrl } from '@necropolis/core';

/** The rejected and edge-case inputs named in the design. */
export const FIXED_URLS = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  'data:text/html,<b>x</b>',
  'file:///etc/passwd',
  '//evil.example/x',
  '/relative/path',
  'ftp://h/x',
  'https://a.example/b c',
  'https://a.example/\u0000',
  ' https://a.example',
] as const;

/** Clean http(s) URLs, hostile URLs, arbitrary junk and `undefined`. */
export const hostileUrl: fc.Arbitrary<string | undefined> = fc.oneof(
  fc.webUrl(),
  fc.constantFrom(...FIXED_URLS),
  fc.string(),
  fc.constant(undefined),
);

/** Assert the Property 7 outcome of `safeLink(label, url)` given the resulting node. */
export function expectLinkOutcome(node: Node, label: string, url: string | undefined): void {
  const accepted = url === undefined ? undefined : safeRegistryUrl(url);
  if (accepted === undefined) {
    expect(node.nodeType).toBe(Node.TEXT_NODE);
    expect((node as Text).data).toBe(label);
    return;
  }
  const a = node as HTMLAnchorElement;
  expect(a.tagName).toBe('A');
  expect(a.getAttribute('href')).toBe(accepted);
  expect(['https:', 'http:']).toContain(new URL(accepted).protocol);
  expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  expect(a.textContent).toBe(label);
}
