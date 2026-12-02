// SPDX-License-Identifier: AGPL-3.0-only
// hook-check tests. Child processes run in fixture mode with the hook JSON on stdin;
// no test installs anything or reaches the network.

import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runHookCheck } from './hook-check.js';
import type { Ctx } from './cli.js';

const GATE = fileURLToPath(new URL('../bin/gate.js', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function event(command: unknown, toolCwd: string | null = ROOT, cwd = ROOT): string {
  return JSON.stringify({
    hook_event_name: 'preToolUse',
    cwd,
    tool_name: 'execute_bash',
    tool_input: { command, cwd: toolCwd },
  });
}

function spawnHook(stdin: string, cwd = ROOT) {
  const r = spawnSync(process.execPath, [GATE, 'hook-check'], {
    input: stdin,
    cwd,
    encoding: 'utf-8',
    env: { ...process.env, NECROPOLIS_FIXTURES: '1' },
    timeout: 30000,
  });
  return { code: r.status, err: r.stderr, out: r.stdout };
}

describe('hook-check (spawned, fixture mode)', () => {
  it('blocks `npm install request` naming got and its source', () => {
    const r = spawnHook(event('npm install request'));
    expect(r.code).toBe(2);
    expect(r.err).toContain('got');
    expect(r.err).toContain('https://www.npmjs.com/package/got');
  });

  it('blocks an absolute-path npm', () => {
    expect(spawnHook(event('/usr/bin/npm install request')).code).toBe(2);
  });

  it('blocks a chained command', () => {
    expect(spawnHook(event('cd app && npm install request')).code).toBe(2);
  });

  it('blocks `pip install nose` naming pytest', () => {
    const r = spawnHook(event('pip install nose'));
    expect(r.code).toBe(2);
    expect(r.err).toContain('pytest');
  });

  it('allows `npm install undici`', () => {
    expect(spawnHook(event('npm install undici')).code).toBe(0);
  });

  it('allows `ls` with nothing on stderr', () => {
    const r = spawnHook(event('ls'));
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
  });

  it('uses the top-level cwd when tool_input.cwd is null: same verdict', () => {
    const a = spawnHook(event('npm install request', null));
    const b = spawnHook(event('npm install request', ROOT));
    expect(a.code).toBe(2);
    const strip = (t: string) => t.replace(/observed \S+/g, 'observed T');
    expect(strip(a.err)).toBe(strip(b.err));
  });

  it('works when started from another directory by absolute path', () => {
    const r = spawnHook(event('npm install request'), tmpdir());
    expect(r.code).toBe(2);
    expect(r.err).toContain('got');
  });

  it('lists both packages of a line with two blocked installs', () => {
    const r = spawnHook(event('npm install request && pip install nose'));
    expect(r.code).toBe(2);
    expect(r.err).toContain('request');
    expect(r.err).toContain('nose');
    expect(r.err).toContain('got');
    expect(r.err).toContain('pytest');
    expect(r.err).toContain('Install got instead.');
    expect(r.err).toContain('Install pytest instead.');
  });

  it('fails open with a Note on an event without a command', () => {
    const r = spawnHook(JSON.stringify({ tool_name: 'execute_bash', tool_input: {} }));
    expect(r.code).toBe(0);
    expect(r.err).toContain('necropolis:');
  });

  it('fails open with a Note on a non-string command', () => {
    const r = spawnHook(event(42));
    expect(r.code).toBe(0);
    expect(r.err).toContain('necropolis:');
  });

  it('fails open with a Note on malformed JSON', () => {
    const r = spawnHook('{not json');
    expect(r.code).toBe(0);
    expect(r.err).toContain('necropolis:');
  });
});

describe('hook-check (in-process, injected failures)', () => {
  function ctxFor(stdin: string) {
    let err = '';
    const ctx: Ctx = {
      args: [],
      json: false,
      deps: async () => {
        throw new Error('deps should not be needed');
      },
      readStdin: async () => stdin,
      out: () => {},
      err: (t) => {
        err += t;
      },
    };
    return { ctx, get err() { return err; } };
  }

  it('fails open with a Note when the gate module fails to load', async () => {
    const h = ctxFor(event('npm install request'));
    const code = await runHookCheck(h.ctx, {
      loadRunGate: async () => {
        throw new Error('boom');
      },
    });
    expect(code).toBe(0);
    expect(h.err).toContain('boom');
  });

  it('fails open with a Note when stdin cannot be read', async () => {
    const h = ctxFor('');
    h.ctx.readStdin = async () => {
      throw new Error('stdin broke');
    };
    expect(await runHookCheck(h.ctx)).toBe(0);
    expect(h.err).toContain('stdin broke');
  });

  it('does not load the gate for a non-install command', async () => {
    const h = ctxFor(event('ls -la'));
    const code = await runHookCheck(h.ctx, {
      loadRunGate: async () => {
        throw new Error('must not load');
      },
    });
    expect(code).toBe(0);
    expect(h.err).toBe('');
  });
});
