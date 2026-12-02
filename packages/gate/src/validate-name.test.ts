// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { validateNpmName, validatePypiName, validateVersion } from './validate-name.js';

describe('validatePypiName', () => {
  it('rejects a leading dot with a Note naming the input', () => {
    const r = validatePypiName('.hidden');
    expect(r.ok).toBe(false);
    expect(r.note?.text).toContain('.hidden');
  });

  it('normalises _ and . runs to a single dash and lowercases', () => {
    expect(validatePypiName('Zope.Interface_Core')).toEqual({ ok: true, normalizedName: 'zope-interface-core' });
    expect(validatePypiName('a__b..c--d').normalizedName).toBe('a-b-c-d');
  });

  it('rejects a trailing separator, empty and non-ASCII names', () => {
    expect(validatePypiName('foo_').ok).toBe(false);
    expect(validatePypiName('').ok).toBe(false);
    expect(validatePypiName('päckchen').ok).toBe(false);
  });

  it('strips control characters from the Note', () => {
    expect(validatePypiName('bad\u001b[31m name').note?.text).not.toMatch(/\u001b/);
  });
});

describe('validateNpmName', () => {
  it('accepts plain and scoped lowercase names', () => {
    expect(validateNpmName('left-pad')).toEqual({ ok: true, normalizedName: 'left-pad' });
    expect(validateNpmName('@types/node').ok).toBe(true);
  });

  it('rejects a leading dot or underscore', () => {
    expect(validateNpmName('.bin').ok).toBe(false);
    expect(validateNpmName('_private').ok).toBe(false);
  });

  it('accepts 214 characters and rejects 215', () => {
    expect(validateNpmName('a'.repeat(214)).ok).toBe(true);
    expect(validateNpmName('a'.repeat(215)).ok).toBe(false);
  });

  it('counts the ceiling on the full @scope/name', () => {
    expect(validateNpmName('@' + 'a'.repeat(100) + '/' + 'b'.repeat(112)).ok).toBe(true); // 214
    expect(validateNpmName('@' + 'a'.repeat(100) + '/' + 'b'.repeat(113)).ok).toBe(false); // 215
  });

  it('rejects an uppercase scope or name', () => {
    expect(validateNpmName('@Scope/pkg').ok).toBe(false);
    expect(validateNpmName('@scope/Pkg').ok).toBe(false);
  });

  it('rejects malformed scopes and unsafe characters', () => {
    expect(validateNpmName('@scope').ok).toBe(false);
    expect(validateNpmName('@scope/').ok).toBe(false);
    expect(validateNpmName('a b').ok).toBe(false);
    expect(validateNpmName('a/b').ok).toBe(false);
  });
});

describe('validateVersion', () => {
  it('returns nothing for an absent version', () => {
    expect(validateVersion('npm', undefined)).toEqual({});
  });

  it('keeps exact versions', () => {
    expect(validateVersion('pypi', '2.31.0')).toEqual({ version: '2.31.0' });
    expect(validateVersion('pypi', '1.0.0rc1')).toEqual({ version: '1.0.0rc1' });
    expect(validateVersion('npm', '4.17.21')).toEqual({ version: '4.17.21' });
    expect(validateVersion('npm', '1.0.0-beta.1+build.5')).toEqual({ version: '1.0.0-beta.1+build.5' });
  });

  it('discards a range with a Note', () => {
    const npm = validateVersion('npm', '^4.17.0');
    expect(npm.version).toBeUndefined();
    expect(npm.note?.text).toContain('^4.17.0');
    const py = validateVersion('pypi', '>=1.0,<2');
    expect(py.version).toBeUndefined();
    expect(py.note).toBeDefined();
  });

  it('discards a dist-tag, a wildcard and leading-zero semver', () => {
    expect(validateVersion('npm', 'latest').version).toBeUndefined();
    expect(validateVersion('pypi', '1.*').version).toBeUndefined();
    expect(validateVersion('npm', '01.2.3').version).toBeUndefined();
    expect(validateVersion('npm', '1.2').version).toBeUndefined();
  });
});
