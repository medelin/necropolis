// SPDX-License-Identifier: AGPL-3.0-only
// The hardened git helper. child_process is mocked for the argument checks; the timeout
// test runs a fake `git` first on PATH. Nothing touches the network.

import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventEmitter as Emitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = [];
vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>();
  const { EventEmitter } = await import('node:events');
  return {
    ...real,
    spawn: (cmd: string, args: string[], opts: Record<string, unknown>) => {
      if (cmd !== 'git' || process.env.REAL_SPAWN === '1') return real.spawn(cmd, args, opts as never);
      calls.push({ cmd, args, opts });
      const child = new EventEmitter() as Emitter & { stdout: Emitter; kill: () => void };
      child.stdout = Object.assign(new EventEmitter(), { destroy: () => undefined });
      child.kill = () => undefined;
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('ok'));
        child.emit('close', 0);
      });
      return child;
    },
  };
});

import { GIT_HARDENING_ARGS, gitEnv, runGit } from './git.js';

let dir: string;
let savedPath: string | undefined;
beforeEach(async () => {
  calls.length = 0;
  dir = await mkdtemp(join(tmpdir(), 'necropolis-git-'));
  savedPath = process.env.PATH;
});
afterEach(async () => {
  process.env.PATH = savedPath;
  delete process.env.REAL_SPAWN;
  await rm(dir, { recursive: true, force: true });
});

describe('runGit hardening', () => {
  it('puts the hardening arguments before the subcommand, with no shell', async () => {
    expect(await runGit(['status', '--porcelain=v1'], dir)).toBe('ok');
    const c = calls[0]!;
    expect(c.cmd).toBe('git');
    expect(c.args).toEqual([
      '--no-optional-locks',
      '-c', 'core.fsmonitor=false',
      '-c', 'core.hooksPath=/dev/null',
      '-c', 'diff.external=',
      '-c', 'core.pager=cat',
      'status', '--porcelain=v1',
    ]);
    expect(c.args.slice(0, GIT_HARDENING_ARGS.length)).toEqual([...GIT_HARDENING_ARGS]);
    expect(c.opts.shell).toBe(false);
    expect(c.opts.cwd).toBe(dir);
  });

  it('passes only PATH and the three fixed variables', async () => {
    process.env.PATH = '/usr/bin';
    process.env.GIT_DIR = '/elsewhere';
    process.env.SECRET_TOKEN = 'abcdefgh12345678';
    try {
      await runGit(['rev-parse', '--show-toplevel'], dir);
    } finally {
      delete process.env.GIT_DIR;
      delete process.env.SECRET_TOKEN;
    }
    expect(calls[0]!.opts.env).toEqual({
      PATH: '/usr/bin',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
    });
    expect(Object.keys(gitEnv()).sort()).toEqual(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_TERMINAL_PROMPT', 'PATH']);
  });

  it('kills a hanging git when the timeout expires', async () => {
    const bin = join(dir, 'bin');
    await import('node:fs/promises').then((f) => f.mkdir(bin));
    const pidFile = join(dir, 'pid');
    await writeFile(join(bin, 'git'), `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 30\n`);
    await chmod(join(bin, 'git'), 0o755);
    process.env.PATH = `${bin}:${savedPath}`;
    process.env.REAL_SPAWN = '1';
    const t0 = Date.now();
    await expect(runGit(['status'], dir, 300)).rejects.toThrow(/timed out/);
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(existsSync(pidFile)).toBe(true);
    const pid = Number((await import('node:fs/promises').then((f) => f.readFile(pidFile, 'utf8'))).trim());
    await new Promise((r) => setTimeout(r, 200));
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
    }
    expect(alive).toBe(false);
  });
});
