// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { renderEpitaph } from './epitaph.js';
import type { ScoredPackage } from './scorer.js';
import type { Entry } from '../parsers/types.js';

function pkg(overrides: Partial<ScoredPackage>): ScoredPackage {
  const entry: Entry = { name: 'nose', ecosystem: 'pypi' };
  return {
    entry,
    state: 'adrift',
    contaminated: false,
    ringCount: 0,
    advisoryCount: 0,
    evidence: [],
    epitaph: '',
    lastPublishedAt: '2015-06-02T00:00:00Z',
    ...overrides,
  } as ScoredPackage;
}

describe('renderEpitaph templates', () => {
  it('alive', () => {
    expect(renderEpitaph(pkg({ state: 'alive' }))).toBe(
      'nose sails on. Last transmission: 2 June 2015.',
    );
  });

  it('adrift, with successor (design example)', () => {
    expect(
      renderEpitaph(pkg({ successor: { name: 'pytest', source_url: 'https://example.com' } })),
    ).toBe('Here drifts nose. Last transmission: 2 June 2015. Survived by pytest.');
  });

  it('wreck by deprecation signal', () => {
    expect(
      renderEpitaph(
        pkg({ state: 'wreck', wreckReason: 'deprecated', signalDetail: 'use pytest instead' }),
      ),
    ).toBe('Here lies nose. Deprecated: use pytest instead.');
  });

  it('wreck by yank signal', () => {
    expect(
      renderEpitaph(
        pkg({ state: 'wreck', wreckReason: 'yanked', signalDetail: 'security issue' }),
      ),
    ).toBe('Here lies nose. Yanked from orbit: security issue.');
  });

  it('wreck by inactive classifier', () => {
    expect(renderEpitaph(pkg({ state: 'wreck', wreckReason: 'inactive' }))).toBe(
      'Here lies nose. Registry classified inactive.',
    );
  });

  it('wreck presumed lost by age', () => {
    expect(renderEpitaph(pkg({ state: 'wreck', wreckReason: 'presumed' }))).toBe(
      'Wreck of nose. Presumed lost. Last signal: 2015.',
    );
  });

  it('wreck without reason falls back to presumed', () => {
    expect(renderEpitaph(pkg({ state: 'wreck', wreckReason: undefined }))).toBe(
      'Wreck of nose. Presumed lost. Last signal: 2015.',
    );
  });

  it('unknown state', () => {
    expect(renderEpitaph(pkg({ state: 'unknown', lastPublishedAt: undefined }))).toBe(
      'Ghost: nose. No signal from the registry.',
    );
  });

  it('infers wreck reason from evidence text', () => {
    expect(
      renderEpitaph(
        pkg({
          state: 'wreck',
          evidence: [
            {
              fact: 'Deprecated by maintainer: superseded by pytest',
              source_url: 'https://pypi.org/pypi/nose/json',
              observed_at: '2026-10-01T00:00:00Z',
            },
          ],
        }),
      ),
    ).toBe('Here lies nose. Deprecated: Deprecated by maintainer: superseded by pytest.');
  });
});

describe('word "dead" and successor handling', () => {
  const allStates: Array<Partial<ScoredPackage>> = [
    { state: 'alive', lastPublishedAt: '2015-06-02T00:00:00Z' },
    { state: 'adrift', lastPublishedAt: '2015-06-02T00:00:00Z' },
    { state: 'wreck', wreckReason: 'deprecated', signalDetail: 'use pytest instead' },
    { state: 'wreck', wreckReason: 'yanked', signalDetail: 'security issue' },
    { state: 'wreck', wreckReason: 'inactive' },
    { state: 'wreck', wreckReason: 'presumed', lastPublishedAt: '2015-06-02T00:00:00Z' },
    { state: 'unknown', lastPublishedAt: undefined },
  ];

  it('the word "dead" never appears in any rendered template, explicit signals included', () => {
    for (const overrides of allStates) {
      const out = renderEpitaph(pkg(overrides as Partial<ScoredPackage>));
      expect(out).not.toMatch(/\bdead\b/i);
    }
  });

  it('age-only wrecks say "Presumed lost", never "dead"', () => {
    const out = renderEpitaph(
      pkg({ state: 'wreck', wreckReason: 'presumed' }),
    );
    expect(out).toContain('Presumed lost');
    expect(out).not.toMatch(/\bdead\b/i);
    expect(out).not.toContain('silent since');
  });

  it('successor is appended when present and absent otherwise', () => {
    const withSucc = renderEpitaph(
      pkg({
        state: 'adrift',
        successor: { name: 'pytest', source_url: 'https://example.com' },
      }),
    );
    expect(withSucc.endsWith(' Survived by pytest.')).toBe(true);

    const noSucc = renderEpitaph(pkg({ state: 'adrift' }));
    expect(noSucc.endsWith(' Survived by pytest.')).toBe(false);
    expect(noSucc).not.toContain('Survived by');
  });
});

describe('renderEpitaph properties', () => {
  // **Validates: Requirements 6.9**
  it('never contains the word "dead" and is deterministic', () => {
    const states = ['alive', 'adrift', 'wreck', 'unknown'] as const;
    const reasonArb = fc.constantFrom(
      undefined,
      'deprecated' as const,
      'yanked' as const,
      'inactive' as const,
      'presumed' as const,
    );
    const pkgArb = fc.record({
      name: fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/),
      state: fc.constantFrom(...states),
      reason: reasonArb,
      detail: fc.option(
        fc
          .asciiString({ maxLength: 20 })
          .filter((s) => !/\bdead\b/i.test(s)), // detail text itself must not smuggle "dead"
        { nil: undefined },
      ),
      published: fc.option(
        fc.constantFrom('2015-06-02T00:00:00Z', '2020-01-31T12:00:00Z'),
        { nil: undefined },
      ),
      successor: fc.option(fc.constant('pytest'), { nil: undefined }),
    });

    fc.assert(
      fc.property(pkgArb, (p) => {
        const base = pkg({
          state: p.state,
          wreckReason: p.reason,
          signalDetail: p.detail,
          lastPublishedAt: p.published,
          successor: p.successor ? { name: p.successor, source_url: 'https://example.com' } : undefined,
          entry: { name: p.name, ecosystem: 'pypi' },
        });
        const out = renderEpitaph(base);
        expect(out).not.toMatch(/\bdead\b/i);
        expect(renderEpitaph(base)).toBe(out); // deterministic
        if (base.successor) expect(out.endsWith(' Survived by pytest.')).toBe(true);
        return true;
      }),
    );
  });
});
