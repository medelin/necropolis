// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import type { CheckPackageResult, CoreDeps, State } from '@necropolis/core';
import { isBlocked, runGate } from './gate.js';
import type { CheckPackageFn } from './gate.js';

interface Calls {
  list: Array<{ ecosystem: string; name: string; version: string | undefined }>;
  fetches: number;
}

function makeDeps(calls: Calls): CoreDeps {
  return {
    fetch: async () => {
      calls.fetches += 1;
      throw new Error('network must not be used');
    },
    clock: { now: () => 0 },
    cache: { get: () => undefined, set: () => undefined },
  };
}

function result(
  name: string,
  state: State,
  contaminated: boolean,
  extra: Partial<CheckPackageResult> = {},
): CheckPackageResult {
  return {
    entry: { name, ecosystem: 'npm' },
    state,
    contaminated,
    ringCount: contaminated ? 1 : 0,
    evidence: [{ fact: `${name} is ${state}`, source_url: 'https://example.org/x', observed_at: '2026-01-01T00:00:00.000Z' }],
    epitaph: '',
    ...extra,
  };
}

/** Stub keyed by package name; unlisted names are alive and clean. */
function stub(calls: Calls, table: Record<string, CheckPackageResult>): CheckPackageFn {
  return async (ecosystem, name, version) => {
    calls.list.push({ ecosystem, name, version });
    return table[name] ?? result(name, 'alive', false);
  };
}

async function gate(commandLine: string, table: Record<string, CheckPackageResult> = {}) {
  const calls: Calls = { list: [], fetches: 0 };
  const res = await runGate(commandLine, makeDeps(calls), { checkPackage: stub(calls, table) });
  return { res, calls };
}

describe('verdict table', () => {
  const rows: Array<[State, boolean, 'allow' | 'block']> = [
    ['alive', false, 'allow'],
    ['alive', true, 'block'],
    ['adrift', false, 'allow'],
    ['adrift', true, 'block'],
    ['wreck', false, 'block'],
    ['wreck', true, 'block'],
    ['unknown', false, 'allow'],
  ];
  for (const [state, contaminated, verdict] of rows) {
    it(`${state} contaminated=${contaminated} -> ${verdict}`, async () => {
      const { res } = await gate('npm install foo@1.0.0', { foo: result('foo', state, contaminated) });
      expect(res.verdict).toBe(verdict);
      expect(res.checks).toHaveLength(1);
      expect(res.checks[0]!.blocked).toBe(verdict === 'block');
      expect(res.internalError).toBeUndefined();
    });
  }

  it('invalid name -> allow, state invalid, never blocked', async () => {
    const { res } = await gate('npm install _bad');
    expect(res.verdict).toBe('allow');
    expect(res.checks[0]!.state).toBe('invalid');
    expect(res.checks[0]!.blocked).toBe(false);
    expect(isBlocked({ state: 'invalid', contaminated: true })).toBe(false);
  });
});

describe('notes', () => {
  it('invalid name makes no lookup and records a Note', async () => {
    const { res, calls } = await gate('npm install _bad');
    expect(calls.list).toHaveLength(0);
    expect(res.notes.some((n) => n.text.includes('_bad'))).toBe(true);
  });

  it('invalid name makes no fetch call with the real Core lookup', async () => {
    const calls: Calls = { list: [], fetches: 0 };
    const res = await runGate('npm install _bad', makeDeps(calls));
    expect(calls.fetches).toBe(0);
    expect(res.verdict).toBe('allow');
  });

  it('unknown state records "no signal" with the failure evidence', async () => {
    const { res } = await gate('npm install foo@1.0.0', {
      foo: result('foo', 'unknown', false, {
        evidence: [{ fact: 'Registry lookup failed for https://r.example/foo', source_url: 'https://r.example/foo', observed_at: 'x' }],
      }),
    });
    const note = res.notes.find((n) => n.text.includes('no signal'));
    expect(note?.text).toContain('Registry lookup failed for https://r.example/foo');
  });

  it('package without a pinned version records "not checked for vulnerabilities"', async () => {
    const { res, calls } = await gate('npm install foo');
    expect(calls.list[0]!.version).toBeUndefined();
    expect(res.notes.some((n) => n.text.includes('not checked for vulnerabilities'))).toBe(true);
  });

  it('records the unpinned Note once per package, even when the package is named twice', async () => {
    const { res } = await gate('npm install undici && npm install undici');
    const unpinned = res.notes.filter((n) => n.text.includes('not checked for vulnerabilities'));
    expect(unpinned).toHaveLength(1);
  });

  it('pinned version produces no vulnerability Note', async () => {
    const { res, calls } = await gate('npm install foo@1.2.3');
    expect(calls.list[0]!.version).toBe('1.2.3');
    expect(res.notes).toHaveLength(0);
  });
});

describe('fail open', () => {
  it('an invalid or unknown package does not hide a block from another package', async () => {
    const { res } = await gate('npm install _bad gone@1.0.0 dead@1.0.0', {
      gone: result('gone', 'unknown', false),
      dead: result('dead', 'wreck', false),
    });
    expect(res.verdict).toBe('block');
    expect(res.checks.map((c) => c.blocked)).toEqual([false, false, true]);
  });

  it('an internal error yields allow with internalError', async () => {
    const calls: Calls = { list: [], fetches: 0 };
    const boom: CheckPackageFn = async () => {
      throw new Error('boom');
    };
    const res = await runGate('npm install foo@1.0.0', makeDeps(calls), { checkPackage: boom });
    expect(res.verdict).toBe('allow');
    expect(res.internalError).toBe('boom');
    expect(res.notes.some((n) => n.text.includes('boom'))).toBe(true);
  });
});

describe('no install command', () => {
  it('allows with no checks and no Notes', async () => {
    const { res, calls } = await gate('ls -la && echo hi');
    expect(res).toEqual({ verdict: 'allow', checks: [], notes: [] });
    expect(calls.list).toHaveLength(0);
  });
});
