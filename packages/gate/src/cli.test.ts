// SPDX-License-Identifier: AGPL-3.0-only
// CLI acceptance tests. Fixture mode only; no test issues a network request.

import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCli } from './cli.js';

const CAPTURED_AT = '2026-12-02T10:59:00.560Z';
const clock = { now: () => Date.parse(CAPTURED_AT) };
const env = { NECROPOLIS_FIXTURES: '1' };

async function run(argv: string[], stdin = '') {
  let out = '';
  let err = '';
  const code = await runCli({
    argv,
    env,
    clock,
    readStdin: async () => stdin,
    stdout: (t) => {
      out += t;
    },
    stderr: (t) => {
      err += t;
    },
  });
  return { code, out, err };
}

describe('gate CLI (fixture mode)', () => {
  it('blocks `npm install request` with successor got and its source', async () => {
    const r = await run(['npm install request']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('got');
    expect(r.err).toContain('https://www.npmjs.com/package/got');
    expect(r.err).toContain('Install got instead.');
  });

  it('blocks `pip install nose` with successor pytest and its source', async () => {
    const r = await run(['pip install nose']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Install pytest instead.');
    expect(r.err).toContain('https://pypi.org/pypi/pytest/');
  });

  it('allows `npm install undici`', async () => {
    const r = await run(['npm install undici']);
    expect(r.code).toBe(0);
    expect(r.err).not.toContain('Install ');
  });

  it('reads the command line from stdin when no argument is given', async () => {
    const r = await run([], 'npm install request\n');
    expect(r.code).toBe(2);
  });

  it('blocks a chained command when one package is blocked', async () => {
    const r = await run(['npm install left-pad && pip install flask']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('left-pad');
  });

  it('allows a command with no install and prints nothing', async () => {
    const r = await run(['ls -la']);
    expect(r).toEqual({ code: 0, out: '', err: '' });
  });

  it('`check npm request` blocks', async () => {
    const r = await run(['check', 'npm', 'request']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('got');
  });

  it('`check pypi nose` blocks', async () => {
    expect((await run(['check', 'pypi', 'nose'])).code).toBe(2);
  });

  it('--json prints the GateResult on stdout', async () => {
    const r = await run(['--json', 'npm install request']);
    expect(r.code).toBe(2);
    const parsed = JSON.parse(r.out) as { verdict: string; checks: unknown[] };
    expect(parsed.verdict).toBe('block');
    expect(parsed.checks).toHaveLength(1);
  });

  it('a bad ecosystem is a usage error, exit 1', async () => {
    const r = await run(['check', 'cargo', 'serde']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('usage:');
  });

  it('a missing package is a usage error, exit 1', async () => {
    expect((await run(['check', 'npm'])).code).toBe(1);
  });

  it('an unsafe check argument is a usage error, exit 1', async () => {
    expect((await run(['check', 'npm', 'a b'])).code).toBe(1);
  });
});

describe('gate bin from another working directory', () => {
  const bin = fileURLToPath(new URL('../bin/gate.js', import.meta.url));

  function spawn(args: string[], input?: string) {
    return spawnSync(process.execPath, [bin, ...args], {
      cwd: tmpdir(),
      env: { ...process.env, NECROPOLIS_FIXTURES: '1' },
      input,
      encoding: 'utf-8',
    });
  }

  it('`npm install request` still exits 2 with cwd set to the temp dir', () => {
    const r = spawn([], 'npm install request');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('Install got instead.');
  });

  it('an argument command line works the same way', () => {
    expect(spawn(['pip install nose']).status).toBe(2);
    expect(spawn(['npm install undici']).status).toBe(0);
    expect(spawn(['check', 'cargo', 'x']).status).toBe(1);
  });
});
