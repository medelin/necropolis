// SPDX-License-Identifier: AGPL-3.0-only
// Gap tests for the two parsers: whitespace, line endings, duplicates,
// unicode and very long names. Validates: Requirements 1, 2

import { describe, expect, it } from 'vitest';
import { parseRequirements } from './requirements.js';
import { parsePackageJson } from './package-json.js';

describe('parseRequirements gaps', () => {
  it('whitespace-only text gives no entries and no warnings', () => {
    expect(parseRequirements(' \n\t\n   \r\n')).toEqual({ entries: [], warnings: [] });
  });

  it('CRLF line endings give the same entries as LF', () => {
    const lf = parseRequirements('flask==2.0.0\nnose\n');
    const crlf = parseRequirements('flask==2.0.0\r\nnose\r\n');
    expect(crlf).toEqual(lf);
    expect(crlf.entries.map((e) => e.name)).toEqual(['flask', 'nose']);
  });

  it('keeps a duplicate name as two entries', () => {
    const r = parseRequirements('flask==1.0.0\nFlask==2.0.0\n');
    expect(r.entries.map((e) => [e.name, e.pinnedVersion])).toEqual([
      ['flask', '1.0.0'],
      ['flask', '2.0.0'],
    ]);
  });

  it('a wildcard == is a range, not a pin', () => {
    const [e] = parseRequirements('django==3.2.*').entries;
    expect(e.pinnedVersion).toBeUndefined();
    expect(e.range).toBe('==3.2.*');
  });

  it('a trailing backslash on the last line does not hang or throw', () => {
    expect(parseRequirements('flask==2.0.0 \\').entries.map((e) => e.name)).toEqual(['flask']);
  });

  it('a non-ASCII name is skipped with a warning, not thrown on', () => {
    const r = parseRequirements('\u00fcber==1.0\nflask\n');
    expect(r.entries.map((e) => e.name)).toEqual(['flask']);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].lineNumber).toBe(1);
  });

  it('parses a 20000-character name and normalises it', () => {
    const long = 'A_'.repeat(10000) + 'z';
    const r = parseRequirements(`${long}==1.0`);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].name).toBe('a-'.repeat(10000) + 'z');
  });
});

describe('parsePackageJson gaps', () => {
  it('whitespace-only text is one invalid-JSON warning and no entries', () => {
    const r = parsePackageJson('  \n ');
    expect(r.entries).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });

  it('a name in dependencies and devDependencies yields two entries with the dev flag', () => {
    const r = parsePackageJson(
      JSON.stringify({ dependencies: { left: '1.0.0' }, devDependencies: { left: '1.0.0' } }),
    );
    expect(r.entries.map((e) => [e.name, e.dev])).toEqual([
      ['left', false],
      ['left', true],
    ]);
  });

  it('a non-object root (array, null, string) warns and returns no entries', () => {
    for (const text of ['[]', 'null', '"x"', '42']) {
      const r = parsePackageJson(text);
      expect(r.entries).toEqual([]);
      expect(r.warnings).toHaveLength(1);
    }
  });

  it('a non-string version value does not throw', () => {
    const r = parsePackageJson('{"dependencies":{"a":1,"b":null,"c":{"x":1}}}');
    expect(r.entries.map((e) => e.name)).toEqual(['a', 'b', 'c']);
  });

  it('keeps unicode and very long names', () => {
    const long = 'x'.repeat(10000);
    const r = parsePackageJson(JSON.stringify({ dependencies: { '\u65e5\u672c': '^1.0.0', [long]: '1.2.3' } }));
    expect(r.entries.map((e) => e.name)).toEqual(['\u65e5\u672c', long]);
    expect(r.entries[1].pinnedVersion).toBe('1.2.3');
  });
});
