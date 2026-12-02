// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import type { EvidenceItem } from '@necropolis/core';
import { renderAllowNotes, renderBlockMessage, renderJson } from './render.js';
import type { GateResult, PackageCheck } from './types.js';

const AT = '2026-12-02T00:00:00.000Z';
const URL_NPM = 'https://registry.npmjs.org/x';

function ev(fact: string, source_url = URL_NPM): EvidenceItem {
  return { fact, source_url, observed_at: AT };
}

function check(over: Partial<PackageCheck> & { name?: string; version?: string }): PackageCheck {
  const request: PackageCheck['request'] = { ecosystem: 'npm', name: over.name ?? 'pkg' };
  if (over.version !== undefined) request.version = over.version;
  const { name: _n, version: _v, ...rest } = over;
  return {
    request,
    state: 'wreck',
    contaminated: false,
    ringCount: 0,
    evidence: [ev('Registry npm: latest release of "pkg" is 1.0.0, published 2015-06-02T00:00:00.000Z.')],
    blocked: true,
    ...rest,
  };
}

function result(checks: PackageCheck[], notes: string[] = []): GateResult {
  return {
    verdict: checks.some((c) => c.blocked) ? 'block' : 'allow',
    checks,
    notes: notes.map((text) => ({ text })),
  };
}

const deprecated = check({
  name: 'request',
  version: '2.88.0',
  evidence: [ev('Explicit registry signal: npm deprecation signal: request has been deprecated.')],
  successor: { name: 'got', source_url: 'https://www.npmjs.com/package/got' },
});

describe('state labels', () => {
  it('deprecated', () => {
    expect(renderBlockMessage(result([deprecated]))).toContain(
      'necropolis: blocked request@2.88.0 — wreck — deprecated: request has been deprecated',
    );
  });

  it('yanked', () => {
    const c = check({
      name: 'flask',
      version: '0.1',
      evidence: [ev('Explicit registry signal: PyPI yanked signal for pinned 0.1: broken build.')],
    });
    expect(renderBlockMessage(result([c]))).toContain('flask@0.1 — wreck — yanked from orbit: broken build');
  });

  it('inactive', () => {
    const c = check({
      name: 'nose',
      evidence: [ev('Explicit registry signal: PyPI classifier "Development Status :: 7 - Inactive".')],
    });
    expect(renderBlockMessage(result([c]))).toContain('blocked nose — wreck — registry classified inactive');
  });

  it('presumed', () => {
    const c = check({
      name: 'left-pad',
      evidence: [ev('Last release 2014-03-01T00:00:00.000Z; 150 months of silence as of x.')],
    });
    expect(renderBlockMessage(result([c]))).toContain('blocked left-pad — wreck — presumed lost');
  });

  it('adrift blocked by contamination shows silent since year', () => {
    const c = check({
      name: 'old',
      state: 'adrift',
      contaminated: true,
      ringCount: 1,
      evidence: [ev('Last release 2019-01-01T00:00:00.000Z; 60 months of silence as of x.')],
    });
    expect(renderBlockMessage(result([c]))).toContain('adrift — silent since 2019, contaminated');
  });

  it('unknown label and "no signal"', () => {
    const c = check({ name: 'ghost', state: 'unknown', blocked: true });
    expect(renderBlockMessage(result([c]))).toContain('unknown — no signal');
  });
});

describe('contamination', () => {
  it('prints count, rings and advisory ids', () => {
    const c = check({
      name: 'minimist',
      version: '0.0.8',
      state: 'alive',
      contaminated: true,
      ringCount: 1,
      evidence: [
        ev('OSV.dev reports 2 advisories for minimist 0.0.8: GHSA-aaaa, GHSA-bbbb.', 'https://api.osv.dev/v1/querybatch'),
      ],
    });
    const msg = renderBlockMessage(result([c]));
    expect(msg).toContain('contaminated: 2 advisories (●○○ ring 1) — GHSA-aaaa, GHSA-bbbb');
    expect(msg).toContain('alive — contaminated');
  });
});

describe('source URLs', () => {
  it('prints the URL and observed time', () => {
    expect(renderBlockMessage(result([deprecated]))).toContain(`source: ${URL_NPM} · observed ${AT}`);
  });

  it('prints (link withheld) for an empty URL', () => {
    const c = check({
      evidence: [ev('fact', '')],
      successor: { name: 'got', source_url: '' },
    });
    const msg = renderBlockMessage(result([c]));
    expect(msg).toContain('source: (link withheld) · observed');
    expect(msg).toContain('successor: got — suggested, see (link withheld)');
  });
});

describe('plain text', () => {
  it('strips control characters and caps each line at 300 characters', () => {
    const c = check({
      evidence: [ev('bad\u0000\u001b[31m\u0007text' + 'x'.repeat(500))],
    });
    const msg = renderBlockMessage(result([c]));
    expect(msg).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
    for (const line of msg.split('\n')) expect(line.length).toBeLessThanOrEqual(301);
    expect(msg).toContain('bad[31mtext');
  });
});

describe('endings', () => {
  it('single blocked package with successor ends with exactly one Install sentence', () => {
    const msg = renderBlockMessage(result([deprecated]));
    expect(msg).toContain('successor: got — suggested, see https://www.npmjs.com/package/got');
    expect(msg.endsWith('\nInstall got instead.')).toBe(true);
    expect(msg.match(/Install .* instead\./g)).toHaveLength(1);
    expect(msg).not.toContain('uninstalled');
  });

  it('single blocked package without successor ends with the leave-uninstalled request', () => {
    const msg = renderBlockMessage(result([check({ name: 'orphan' })]));
    expect(msg).toContain('Leave "orphan" uninstalled.');
    expect(msg.endsWith('before anything is installed.')).toBe(true);
    expect(msg).not.toContain('instead.');
    expect(msg).not.toContain('successor:');
  });

  it('two blocked packages with successors: one block each and two Install sentences in order', () => {
    const nose = check({
      name: 'nose',
      evidence: [ev('Explicit registry signal: PyPI classifier "Development Status :: 7 - Inactive".')],
      successor: { name: 'pytest', source_url: 'https://pypi.org/project/pytest/' },
    });
    const msg = renderBlockMessage(result([deprecated, nose]));
    expect(msg.match(/necropolis: blocked /g)).toHaveLength(2);
    expect(msg).toContain('successor: got — suggested');
    expect(msg).toContain('successor: pytest — suggested, see https://pypi.org/project/pytest/');
    expect(msg.endsWith('Install got instead.\nInstall pytest instead.')).toBe(true);
  });

  it('mixed: Install sentences first, then leave-uninstalled naming only the package without a successor', () => {
    const orphan = check({ name: 'orphan', version: '1.0.0' });
    const msg = renderBlockMessage(result([orphan, deprecated]));
    const install = msg.indexOf('Install got instead.');
    const leave = msg.indexOf('Leave "orphan@1.0.0" uninstalled.');
    expect(install).toBeGreaterThan(-1);
    expect(leave).toBeGreaterThan(install);
    expect(msg.slice(leave)).not.toContain('request');
    expect(msg.endsWith('before anything is installed.')).toBe(true);
  });

  it('none with a successor: only the leave-uninstalled ending naming both', () => {
    const msg = renderBlockMessage(result([check({ name: 'a' }), check({ name: 'b' })]));
    expect(msg).toContain('Leave "a", "b" uninstalled.');
    expect(msg).not.toContain('instead.');
  });

  it('does not list non-blocked packages', () => {
    const fine = check({ name: 'fine', state: 'alive', blocked: false });
    const msg = renderBlockMessage(result([fine, deprecated]));
    expect(msg).not.toContain('fine');
  });
});

describe('the word "dead"', () => {
  const grep = /dead/i;

  it('never appears for presumed or unknown states', () => {
    const presumed = check({
      name: 'old',
      evidence: [ev('Last release 2012-01-01T00:00:00.000Z; 170 months of silence as of x.')],
    });
    const unknown = check({
      name: 'ghost',
      state: 'unknown',
      evidence: [ev('Registry npm returned no data or 404 for "ghost".')],
    });
    const adrift = check({
      name: 'slow',
      state: 'adrift',
      contaminated: true,
      ringCount: 1,
      evidence: [ev('Last release 2020-01-01T00:00:00.000Z; 60 months of silence as of x.')],
    });
    expect(renderBlockMessage(result([presumed]))).not.toMatch(grep);
    expect(renderBlockMessage(result([unknown]))).not.toMatch(grep);
    expect(renderBlockMessage(result([adrift]))).not.toMatch(grep);
    expect(renderBlockMessage(result([presumed, unknown, adrift]))).not.toMatch(grep);
  });
});

describe('renderAllowNotes and renderJson', () => {
  it('lists notes, and is empty without notes', () => {
    const r = result([], ['skipped local path argument: ./x', 'second']);
    expect(renderAllowNotes(r)).toBe(
      'necropolis: allow — notes:\n  - skipped local path argument: ./x\n  - second',
    );
    expect(renderAllowNotes(result([]))).toBe('');
  });

  it('serialises the GateResult directly', () => {
    const r = result([deprecated], ['n']);
    expect(JSON.parse(renderJson(r))).toEqual(JSON.parse(JSON.stringify(r)));
    expect(JSON.parse(renderJson(r)).verdict).toBe('block');
  });
});
