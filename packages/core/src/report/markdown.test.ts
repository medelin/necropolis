// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import type { AuditResult, AuditSummary } from '../audit.js';
import type { ScoredPackage } from '../scoring/scorer.js';
import type { Entry } from '../parsers/types.js';
import { renderMarkdown } from './markdown.js';

// ---------------------------------------------------------------------------
// Fixture builders matching the real shapes
// ---------------------------------------------------------------------------

function entry(name: string, ecosystem: 'pypi' | 'npm' = 'npm', pinnedVersion?: string): Entry {
  return { name, ecosystem, pinnedVersion };
}

type PkgOverrides = Partial<Omit<ScoredPackage, 'entry'>>;

function pkg(entryObj: Entry, overrides: PkgOverrides = {}): ScoredPackage {
  return {
    entry: entryObj,
    state: 'alive',
    contaminated: false,
    ringCount: 0,
    advisoryCount: 0,
    evidence: [],
    epitaph: '',
    ...overrides,
  };
}

function zeroSummary(): AuditSummary {
  return { alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 };
}

/** The full graveyard: one package per state, plus contamination and successor. */
function fullResult(): AuditResult {
  const alive = pkg(entry('chalk'), {
    state: 'alive',
    lastPublishedAt: '2024-11-01T10:00:00.000Z',
    evidence: [
      {
        fact: 'Registry npm: latest release of "chalk" is 5.3.0, published 2024-11-01T10:00:00.000Z.',
        source_url: 'https://registry.npmjs.org/chalk',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
    ],
    epitaph: 'Still in formation.',
  });

  const adrift = pkg(entry('nose', 'pypi', '1.3.7'), {
    state: 'adrift',
    lastPublishedAt: '2015-06-02T00:00:00.000Z',
    evidence: [
      {
        fact: 'Registry pypi: latest release of "nose" is 1.3.7, published 2015-06-02T00:00:00.000Z.',
        source_url: 'https://pypi.org/pypi/nose/json',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
      {
        fact: 'Last release 2015-06-02; 138 months of silence.',
        source_url: 'https://pypi.org/pypi/nose/json',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
    ],
    epitaph: 'Silent since 2015.',
  });

  const wreck = pkg(entry('left-pad'), {
    state: 'wreck',
    wreckReason: 'deprecated',
    signalDetail: 'no longer maintained',
    lastPublishedAt: '2016-02-01T00:00:00.000Z',
    evidence: [
      {
        fact: 'Registry npm: latest release of "left-pad" is 1.3.0, published 2016-02-01T00:00:00.000Z.',
        source_url: 'https://registry.npmjs.org/left-pad',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
      {
        fact: 'Explicit registry signal: npm deprecation signal: no longer maintained.',
        source_url: 'https://registry.npmjs.org/left-pad',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
    ],
    epitaph: 'Here drifts left-pad. Survived by alternative-string-padder.',
  });

  const contaminated = pkg(entry('pycrypto', 'pypi', '2.6.1'), {
    state: 'wreck',
    wreckReason: 'presumed',
    contaminated: true,
    ringCount: 2,
    advisoryCount: 4,
    lastPublishedAt: '2013-10-19T00:00:00.000Z',
    evidence: [
      {
        fact: 'Registry pypi: latest release of "pycrypto" is 2.6.1, published 2013-10-19T00:00:00.000Z.',
        source_url: 'https://pypi.org/pypi/pycrypto/json',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
      {
        fact: 'OSV.dev reports 4 advisories for pycrypto 2.6.1: PYSEC-2013-1, PYSEC-2013-2, PYSEC-2013-3, GHSA-test-0001-abcd.',
        source_url: 'https://api.osv.dev/v1/querybatch',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
      {
        fact: 'Advisory PYSEC-2013-1 affects pycrypto 2.6.1.',
        source_url: 'https://api.osv.dev/v1/vulns/PYSEC-2013-1',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
    ],
    epitaph: 'Contaminated wreck. Keep your distance.',
  });

  const unknown = pkg(entry('ghost-ship', 'pypi'), {
    state: 'unknown',
    evidence: [
      {
        fact: 'Registry pypi returned no data or 404 for "ghost-ship".',
        source_url: 'https://pypi.org/pypi/ghost-ship/json',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
    ],
    epitaph: 'No signal.',
  });

  const withSuccessor = pkg(entry('request'), {
    state: 'adrift',
    lastPublishedAt: '2020-02-11T00:00:00.000Z',
    successor: {
      name: 'undici',
      source_url: 'https://github.com/nodejs/undici',
    },
    evidence: [
      {
        fact: 'Repository URL: https://github.com/request/request.',
        source_url: 'https://github.com/request/request',
        observed_at: '2026-10-31T12:00:00.000Z',
      },
    ],
    epitaph: 'Survived by undici.',
  });

  return {
    summary: { alive: 1, adrift: 2, wreck: 2, unknown: 1, contaminated: 1 },
    packages: [alive, adrift, wreck, contaminated, unknown, withSuccessor],
    warnings: [],
  };
}

/** Count unescaped pipes in a row to derive the number of table cells. */
function cellCount(row: string): number {
  const matches = row.match(/(?<!\\)\|/g);
  return matches ? matches.length : 0;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('renderMarkdown', () => {
  it('emits a summary table with state emoji and counts', () => {
    const md = renderMarkdown(fullResult());
    expect(md).toContain('| ⛵ Alive  |     1 |');
    expect(md).toContain('| 🌊 Adrift |     2 |');
    expect(md).toContain('| 💀 Wreck  |     2 |');
    expect(md).toContain('| ❓ Unknown|     1 |');
    expect(md).toContain('| ☣ Contaminated |   1 |');
  });

  it('renders one row per package with name, state, last release, advisories and epitaph', () => {
    const md = renderMarkdown(fullResult());
    const lines = md.split('\n');

    // chalk: alive, recent release, no advisories
    expect(md).toContain('| chalk | ⛵ alive | 2024-11-01 | — | Still in formation. |');

    // nose: adrift, dated 2015
    expect(md).toContain('| nose | 🌊 adrift | 2015-06-02 | — | Silent since 2015. |');

    // left-pad: wreck
    expect(md).toContain('| left-pad | 💀 wreck | 2016-02-01 | — | Here drifts left-pad. Survived by alternative-string-padder. |');

    // pycrypto: contaminated, 4 advisories -> "☣ 4"
    expect(md).toContain('| pycrypto | 💀 wreck | 2013-10-19 | ☣ 4 | Contaminated wreck. Keep your distance. |');

    // ghost-ship: unknown, no date
    expect(md).toContain('| ghost-ship | ❓ unknown | — | — | No signal. |');

    // request: adrift
    expect(md).toContain('| request | 🌊 adrift | 2020-02-11 | — | Survived by undici. |');

    // Header + one row per package
    const packageRows = lines.filter((l) => l.startsWith('| chalk |') || l.startsWith('| nose |') || l.startsWith('| left-pad |') || l.startsWith('| pycrypto |') || l.startsWith('| ghost-ship |') || l.startsWith('| request |'));
    expect(packageRows.length).toBe(6);
  });

  it('places evidence footnotes below the tables with links to the source URLs', () => {
    const md = renderMarkdown(fullResult());
    const lines = md.split('\n');

    const evidenceHeadingIndex = lines.findIndex((l) => l === '**Evidence**');
    expect(evidenceHeadingIndex).toBeGreaterThan(0);

    // Every table row must come before the evidence heading.
    const lastTableRowIndex = lines.map((l, i) => (l.startsWith('|') ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    expect(lastTableRowIndex).toBeLessThan(evidenceHeadingIndex);

    // Evidence links use markdown [label](url) with the evidence's source_url.
    expect(md).toContain('[PyPI metadata](https://pypi.org/pypi/nose/json)');
    expect(md).toContain('[npm registry](https://registry.npmjs.org/left-pad)');
    expect(md).toContain('[OSV advisory PYSEC-2013-1](https://api.osv.dev/v1/vulns/PYSEC-2013-1)');
    expect(md).toContain('[Repository](https://github.com/request/request)');

    // Observed-at timestamps ride along with every footnote.
    expect(md).toContain('· observed 2026-10-31T12:00:00.000Z');
  });

  it('contains no HTML tags', () => {
    const md = renderMarkdown(fullResult());
    expect(md).not.toMatch(/<[a-zA-Z/][^>]*>/);
  });

  it('emits a summary table with zero counts for an empty result', () => {
    const md = renderMarkdown({ summary: zeroSummary(), packages: [], warnings: [] });
    expect(md).toContain('| State     | Count |');
    expect(md).toContain('| ⛵ Alive  |     0 |');
    expect(md).toContain('| 🌊 Adrift |     0 |');
    expect(md).toContain('| 💀 Wreck  |     0 |');
    expect(md).toContain('| ❓ Unknown|     0 |');
    expect(md).toContain('| ☣ Contaminated |   0 |');
    // No per-package table, no evidence section.
    expect(md).not.toContain('**Evidence**');
    expect(md).not.toContain('| Package |');
  });

  it('escapes pipes so every row keeps the same number of cells', () => {
    const piped = pkg(entry('pipe|dream'), {
      state: 'wreck',
      wreckReason: 'deprecated',
      lastPublishedAt: '2018-01-15T00:00:00.000Z',
      evidence: [
        {
          fact: 'Registry npm: latest release | 2.0.0 | published 2018.',
          source_url: 'https://registry.npmjs.org/pipe%7Cdream',
          observed_at: '2026-10-31T12:00:00.000Z',
        },
      ],
      epitaph: 'Split | in | half.',
    });
    const result: AuditResult = {
      summary: { ...zeroSummary(), wreck: 1 },
      packages: [piped],
      warnings: [],
    };

    const md = renderMarkdown(result);
    const lines = md.split('\n');

    // The package row survived with its name escaped.
    expect(md).toContain('\\|dream');

    // Per-package table: every row (header, separator, data) has 6 pipes = 5 cells.
    const headerIndex = lines.findIndex((l) => l.startsWith('| Package |'));
    expect(headerIndex).toBeGreaterThan(0);
    const tableRows = lines.filter((l, i) => i >= headerIndex && l.startsWith('|') && l.endsWith('|'));
    expect(tableRows.length).toBeGreaterThanOrEqual(3); // header, separator, data
    for (const row of tableRows) {
      expect(cellCount(row)).toBe(6);
    }

    // The epitaph pipe is escaped, not a raw cell separator.
    expect(md).toContain('Split \\| in \\| half.');
  });

  it('keeps table alignment when an epitaph contains a newline', () => {
    const multiline = pkg(entry('multiline'), {
      state: 'adrift',
      lastPublishedAt: '2019-05-20T00:00:00.000Z',
      epitaph: 'line one\nline two',
    });
    const result: AuditResult = {
      summary: { ...zeroSummary(), adrift: 1 },
      packages: [multiline],
      warnings: [],
    };
    const md = renderMarkdown(result);
    expect(md).toContain('line one line two');
    // Newline inside a cell would break the table: the data row is a single line.
    const rows = md.split('\n').filter((l) => l.startsWith('| multiline |'));
    expect(rows).toHaveLength(1);
    expect(cellCount(rows[0])).toBe(6);
  });
});

describe('renderMarkdown: hostile URLs and names', () => {
  it('percent-encodes ( ) [ ] < > in link targets so a URL cannot break out', () => {
    const hostile = 'https://example.com/a(b)[c]<d>e';
    const result: AuditResult = {
      summary: { ...zeroSummary(), alive: 1 },
      packages: [
        pkg(entry('p'), {
          evidence: [
            { fact: 'f', source_url: hostile, observed_at: '2026-10-31T12:00:00.000Z' },
          ],
        }),
      ],
      warnings: [],
    };
    const md = renderMarkdown(result);
    expect(md).toContain('(https://example.com/a%28b%29%5Bc%5D%3Cd%3Ee)');
    const target = /\]\(([^\n]*)\) · observed/.exec(md)![1];
    expect(target).not.toMatch(/[()[\]<>]/);
  });

  it('escapes ( ) [ ] < > and | in package names so tables and links stay intact', () => {
    const name = 'ev](http://x)|[il<b>';
    const result: AuditResult = {
      summary: { ...zeroSummary(), alive: 1 },
      packages: [pkg(entry(name), { epitaph: 'e](http://y)|<i>' })],
      warnings: [],
    };
    const md = renderMarkdown(result);
    const row = md.split('\n').find((l) => l.includes('ev'))!;
    // Unescaped pipes are the only column separators: exactly 6 in a 5-column row.
    expect(row.replace(/\\\|/g, '').match(/\|/g)).toHaveLength(6);
    // Every bracket and angle bracket is backslash-escaped.
    expect(row.replace(/\\[\][[<>|]/g, '')).not.toMatch(/[\][<>]/);
  });
});

describe('renderMarkdown: Markdown injection from names and registry strings', () => {
  /** Render one package with the given name and epitaph, return the output lines. */
  function render(name: string, epitaph = 'e'): string[] {
    const result: AuditResult = {
      summary: { ...zeroSummary(), alive: 1 },
      packages: [pkg(entry(name), { epitaph })],
      warnings: [],
    };
    return renderMarkdown(result).split('\n');
  }

  /** The package table row; the header, separator and row must be consecutive lines. */
  function tableRow(lines: string[]): string {
    const i = lines.findIndex((l) => l.startsWith('| Package |'));
    expect(i).toBeGreaterThan(-1);
    expect(lines[i + 2]).toBeDefined();
    expect(lines[i + 3]).toBe('');
    return lines[i + 2];
  }

  /** Remove every backslash-escaped pair, leaving only the unescaped Markdown syntax. */
  function unescaped(text: string): string {
    return text.replace(/\\[\s\S]/g, '');
  }

  function expectSafeRow(row: string): void {
    const bare = unescaped(row);
    // 5 columns means exactly 6 unescaped pipes.
    expect(bare.match(/\|/g)).toHaveLength(6);
    // No raw link, HTML or code syntax survives.
    expect(bare).not.toMatch(/[\][<>`]/);
    // The row stays on a single line.
    expect(row).not.toMatch(/[\r\n\u0000-\u001f\u007f-\u009f]/);
  }

  const cases: Array<[string, string]> = [
    ['backslash followed by a pipe', 'a\\|b'],
    ['trailing backslash', 'name\\'],
    ['newline', 'a\nb'],
    ['lone carriage return', 'a\rb'],
    ['CR LF', 'a\r\nb'],
    ['control characters', 'a\u0000b\u001bc\u007fd\u0085e\u009ff\tg'],
    ['backticks', 'a`b``c'],
    ['everything together', '\\|`]\r[x](http://evil)<b>\n|\\'],
  ];

  for (const [label, hostile] of cases) {
    it(`keeps the table intact for a name with ${label}`, () => {
      expectSafeRow(tableRow(render(hostile)));
    });

    it(`keeps the table intact for an epitaph with ${label}`, () => {
      expectSafeRow(tableRow(render('p', hostile)));
    });
  }

  it('escapes the backslash before the pipe so the pipe stays escaped', () => {
    const row = tableRow(render('a\\|b'));
    expect(row.startsWith('| a\\\\\\|b |')).toBe(true);
  });

  it('escapes a trailing backslash so it cannot cancel the column separator', () => {
    const row = tableRow(render('name\\'));
    expect(row.startsWith('| name\\\\ |')).toBe(true);
  });

  it('turns newline, lone CR and control characters into spaces', () => {
    expect(tableRow(render('a\nb')).startsWith('| a b |')).toBe(true);
    expect(tableRow(render('a\rb')).startsWith('| a b |')).toBe(true);
    expect(tableRow(render('a\u0000b\u009fc')).startsWith('| a b c |')).toBe(true);
  });

  it('escapes backticks in table cells', () => {
    expect(tableRow(render('a`b')).startsWith('| a\\`b |')).toBe(true);
  });

  describe('evidence lines', () => {
    function evidenceLines(name: string, observedAt: string, url: string): string[] {
      const result: AuditResult = {
        summary: { ...zeroSummary(), alive: 1 },
        packages: [
          pkg(entry(name), {
            evidence: [{ fact: 'f', source_url: url, observed_at: observedAt }],
          }),
        ],
        warnings: [],
      };
      const lines = renderMarkdown(result).split('\n');
      return lines.slice(lines.indexOf('**Evidence**') + 1).filter((l) => l !== '');
    }

    it('keeps one evidence line per item for hostile names', () => {
      for (const [, hostile] of cases) {
        const lines = evidenceLines(hostile, '2026-10-31T12:00:00.000Z', 'https://pypi.org/pypi/x/json');
        expect(lines).toHaveLength(1);
        expect(lines[0].startsWith('- `')).toBe(true);
        // Inline code holds no backtick, newline or control character.
        const code = /^- `([^`]*)`: /.exec(lines[0]);
        expect(code).not.toBeNull();
        expect(code![1]).not.toMatch(/[\r\n\u0000-\u001f\u007f-\u009f]/);
      }
    });

    it('replaces newlines and control characters in inline code with spaces', () => {
      const [line] = evidenceLines('a\nb\rc\u0000d\u009fe`f', '2026-10-31T12:00:00.000Z', 'https://pypi.org/pypi/x/json');
      expect(line.startsWith("- `a b c d e'f`: ")).toBe(true);
    });

    it('neutralises hostile observed_at values', () => {
      const lines = evidenceLines('p', '2026\n- [x](http://evil)|`\\', 'https://pypi.org/pypi/x/json');
      expect(lines).toHaveLength(1);
      expect(unescaped(lines[0].split('observed ')[1])).not.toMatch(/[\][<>`|]/);
    });

    it('percent-encodes backslashes, backticks, whitespace and control characters in URLs', () => {
      const [line] = evidenceLines('p', '2026-10-31T12:00:00.000Z', 'https://e.com/a\\b`c d\ne\u0000');
      const target = /\]\(([^\n]*)\) · observed/.exec(line)![1];
      expect(target).toBe('https://e.com/a%5Cb%60c%20d%0Ae%00');
    });
  });
});
