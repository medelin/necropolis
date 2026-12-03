// SPDX-License-Identifier: AGPL-3.0-only
// Gap tests for name validation: unicode, very long names, Note size.

import { describe, expect, it } from 'vitest';
import { validateNpmName, validatePypiName, validateVersion } from './validate-name.js';

describe('validate-name gaps', () => {
  it('rejects unicode names in both ecosystems, including case-folding tricks', () => {
    for (const name of ['\u65e5\u672c', 'caf\u00e9', '\u0130stanbul', '\uff46\uff4c\uff41\uff53\uff4b']) {
      expect(validatePypiName(name).ok).toBe(false);
      expect(validateNpmName(name).ok).toBe(false);
    }
  });

  it('accepts a very long valid PyPI name (no length ceiling)', () => {
    const name = 'a'.repeat(10_000);
    expect(validatePypiName(name)).toEqual({ ok: true, normalizedName: name });
  });

  it('truncates the Note for a very long invalid name', () => {
    const r = validateNpmName('X'.repeat(10_000));
    expect(r.ok).toBe(false);
    expect(r.note!.text.length).toBeLessThan(300);
    expect(r.note!.text).toContain('...');
  });

  it('rejects an npm scope with an empty name and a bare scope', () => {
    expect(validateNpmName('@scope/').ok).toBe(false);
    expect(validateNpmName('@/pkg').ok).toBe(false);
    expect(validateNpmName('@scope').ok).toBe(false);
  });

  it('rejects whitespace-only and padded names', () => {
    for (const name of ['   ', ' flask', 'flask ']) {
      expect(validatePypiName(name).ok).toBe(false);
      expect(validateNpmName(name).ok).toBe(false);
    }
  });

  it('keeps a pre-release and rejects an empty version string', () => {
    expect(validateVersion('npm', '1.0.0-rc.1').version).toBe('1.0.0-rc.1');
    expect(validateVersion('pypi', '').version).toBeUndefined();
    expect(validateVersion('pypi', '').note).toBeDefined();
  });
});
