// SPDX-License-Identifier: AGPL-3.0-only
// Test helper: generators for hostile registry text. Not imported by app code.

import fc from 'fast-check';

/** Fixed hostile payloads. */
export const HOSTILE_PAYLOADS: readonly string[] = [
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</script>',
  '"><svg onload=x>',
  "'&amp;<>\"'",
  '<a href="javascript:alert(1)">x</a>',
  '</span><b>',
];

/** Strings made of markup-significant characters, plus a little benign text. */
const markupMix: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('<', '>', '&', '"', "'", '/', '=', 'a', ' '), { maxLength: 24 })
  .map((parts) => parts.join(''));

/** Hostile registry text: payloads, random mixes of `<>&"'`, and payloads embedded in noise. */
export const hostileText: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...HOSTILE_PAYLOADS),
  markupMix,
  fc
    .tuple(markupMix, fc.constantFrom(...HOSTILE_PAYLOADS), markupMix)
    .map(([a, b, c]) => a + b + c),
);
