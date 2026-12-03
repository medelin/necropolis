// SPDX-License-Identifier: AGPL-3.0-only
// Gate with the real Core and recorded fixtures: fixture misses and
// duplicate installs. No network: fixture adapter only.

import { describe, expect, it } from 'vitest';
import { runGate } from './gate.js';
import { makeNodeDeps } from './node-deps.js';

const clock = { now: () => Date.parse('2026-12-02T10:59:00.560Z') };
const deps = () => makeNodeDeps({ env: { NECROPOLIS_FIXTURES: '1' }, clock });

describe('runGate against fixtures', () => {
  it('a package without a fixture is unknown, allowed, with a no-signal Note', async () => {
    const res = await runGate('pip install no-such-package-xyz', deps());
    expect(res.verdict).toBe('allow');
    expect(res.internalError).toBeUndefined();
    expect(res.checks[0].state).toBe('unknown');
    expect(res.checks[0].blocked).toBe(false);
    expect(res.notes.some((n) => n.text.includes('no signal'))).toBe(true);
  });

  it('a missing fixture does not hide a block on another package', async () => {
    const res = await runGate('pip install no-such-package-xyz nose', deps());
    expect(res.verdict).toBe('block');
    expect(res.checks.map((c) => c.state)).toEqual(['unknown', 'wreck']);
  });

  it('a blocked package named twice is blocked twice, verdict block', async () => {
    const res = await runGate('pip install nose && pip install nose', deps());
    expect(res.verdict).toBe('block');
    expect(res.checks.filter((c) => c.blocked)).toHaveLength(2);
  });
});
