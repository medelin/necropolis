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

import fc from 'fast-check';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import {
  GIT_CONFIG_DENY_REGEXP,
  GIT_HARDENING_ARGS,
  GitCallError,
  GitConfigCheckError,
  gitEnv,
  hasGitDir,
  isDeniedGitConfigKey,
  isGitConfigTrusted,
  runGit,
  runGitResult,
  untrustedGitConfigKeys,
  type GitResultRunner,
} from './git.js';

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

/** A fake `git` first on PATH, started through the real spawn. */
async function useFakeGit(script: string): Promise<void> {
  const bin = join(dir, 'fakebin');
  await mkdir(bin);
  await writeFile(join(bin, 'git'), `#!/bin/sh\n${script}\n`);
  await chmod(join(bin, 'git'), 0o755);
  process.env.PATH = `${bin}:${savedPath}`;
  process.env.REAL_SPAWN = '1';
}

describe('runGitResult', () => {
  it('resolves with the exit code and stdout for a non-zero exit, and runGit rejects for it', async () => {
    await useFakeGit('echo out; exit 3');
    expect(await runGitResult(['x'], dir)).toEqual({ code: 3, stdout: 'out\n' });
    await expect(runGit(['x'], dir)).rejects.toThrow(/exited with 3/);
  });

  it('resolves with code 0 and shares the hardening arguments and environment with runGit', async () => {
    expect(await runGitResult(['config', '--local'], dir)).toEqual({ code: 0, stdout: 'ok' });
    expect(calls[0]!.args).toEqual([...GIT_HARDENING_ARGS, 'config', '--local']);
    expect(calls[0]!.opts.shell).toBe(false);
    expect(calls[0]!.opts.env).toEqual(gitEnv());
  });

  it('rejects with reason timeout, spawn (with the errno) and overflow', async () => {
    await useFakeGit('exec sleep 30');
    await expect(runGitResult(['x'], dir, 200)).rejects.toMatchObject({ reason: 'timeout' });
    await rm(join(dir, 'fakebin'), { recursive: true });
    await useFakeGit('head -c 9000000 /dev/zero');
    await expect(runGitResult(['x'], dir)).rejects.toMatchObject({ reason: 'overflow' });
    const empty = join(dir, 'empty');
    await mkdir(empty);
    process.env.PATH = empty;
    const err = await runGitResult(['x'], dir).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitCallError);
    expect(err).toMatchObject({ reason: 'spawn', errno: 'ENOENT' });
  });
});

describe('untrustedGitConfigKeys', () => {
  const result =
    (code: number, stdout: string): GitResultRunner =>
    async () => ({ code, stdout });

  it('uses the exact argument vector, after the hardening arguments', async () => {
    const seen: string[][] = [];
    await untrustedGitConfigKeys(dir, 3000, async (args) => {
      seen.push(args);
      return { code: 1, stdout: '' };
    });
    expect(seen).toEqual([['config', '--local', '--name-only', '--get-regexp', GIT_CONFIG_DENY_REGEXP]]);
    expect(GIT_CONFIG_DENY_REGEXP).toBe(
      '^(filter\\.|diff\\..*\\.(textconv|command)|core\\.(sshcommand|alternaterefscommand)|include\\.path$|includeif\\..*\\.path$)',
    );
    await untrustedGitConfigKeys(dir);
    expect(calls[0]!.args).toEqual([...GIT_HARDENING_ARGS, 'config', '--local', '--name-only', '--get-regexp', GIT_CONFIG_DENY_REGEXP]);
  });

  it('exit 1 with empty output means no key', async () => {
    expect(await untrustedGitConfigKeys(dir, 3000, result(1, ''))).toEqual([]);
    expect(await isGitConfigTrusted(dir, 3000, result(1, ''))).toBe(true);
  });

  it('returns every listed key, even one the code check would not match', async () => {
    const keys = await untrustedGitConfigKeys(dir, 3000, result(0, 'filter.Evil.clean\ncore.sshcommand\nodd.key\n'));
    expect(keys).toEqual(['filter.Evil.clean', 'core.sshcommand', 'odd.key']);
    expect(await isGitConfigTrusted(dir, 3000, result(0, 'odd.key\n'))).toBe(false);
  });

  it.each([
    ['exit 1 with output', result(1, 'core.sshcommand\n'), 'exit'],
    ['exit 2', result(2, ''), 'exit'],
    ['exit 128 with output', result(128, 'fatal\n'), 'exit'],
    ['exit 0 without output', result(0, ''), 'exit'],
    [
      'a timeout',
      async () => {
        throw new GitCallError('git timed out', 'timeout');
      },
      'timeout',
    ],
    [
      'an output overflow',
      async () => {
        throw new GitCallError('git output too large', 'overflow');
      },
      'overflow',
    ],
    [
      'a spawn error',
      async () => {
        throw new GitCallError('spawn git ENOENT', 'spawn', 'ENOENT');
      },
      'spawn',
    ],
  ] as const)('%s throws GitConfigCheckError and the configuration is untrusted', async (_n, runner, reason) => {
    const err = await untrustedGitConfigKeys(dir, 3000, runner).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitConfigCheckError);
    expect(err).toMatchObject({ reason });
    expect(await isGitConfigTrusted(dir, 3000, runner)).toBe(false);
  });

  it('carries the spawn errno', async () => {
    const err = await untrustedGitConfigKeys(dir, 3000, async () => {
      throw new GitCallError('x', 'spawn', 'ENOENT');
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ reason: 'spawn', errno: 'ENOENT' });
  });

  it('the code re-check is case-insensitive', () => {
    for (const k of ['filter.Evil.clean', 'FILTER.x.smudge', 'diff.X.textconv', 'Core.SshCommand', 'include.PATH', 'includeIf.gitdir:/a/.path']) {
      expect(isDeniedGitConfigKey(k)).toBe(true);
    }
    for (const k of ['user.name', 'core.autocrlf', 'diff.x.binary', 'remote.origin.url', 'submodule.s.url']) {
      expect(isDeniedGitConfigKey(k)).toBe(false);
    }
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 15, maxLength: 15 }), (flips) => {
        const key = [...'core.sshcommand'].map((c, i) => (flips[i] ? c.toUpperCase() : c)).join('');
        return isDeniedGitConfigKey(key);
      }),
    );
  });

  it('lists the real keys of a temporary repository and nothing for a clean one', async () => {
    process.env.REAL_SPAWN = '1';
    const repo = join(dir, 'repo');
    await mkdir(repo);
    const g = (...a: string[]): string =>
      execFileSync('git', a, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } });
    g('init', '-q');
    g('config', 'user.name', 'Test');
    g('config', 'diff.x.binary', 'true');
    expect(await untrustedGitConfigKeys(repo)).toEqual([]);
    expect(await isGitConfigTrusted(repo)).toBe(true);
    const bad: [string, string][] = [
      ['filter.Evil.clean', 'cat'],
      ['filter.a.smudge', 'cat'],
      ['filter.a.process', 'cat'],
      ['diff.x.textconv', 'cat'],
      ['diff.x.command', 'true'],
      ['core.sshCommand', 'ssh'],
      ['core.alternateRefsCommand', 'true'],
      ['include.path', 'x.cfg'],
      ['includeIf.gitdir:/a/.path', 'x.cfg'],
    ];
    for (const [k, v] of bad) g('config', k, v);
    const keys = (await untrustedGitConfigKeys(repo)).map((k) => k.toLowerCase());
    for (const [k] of bad) expect(keys).toContain(k.toLowerCase());
    expect(await isGitConfigTrusted(repo)).toBe(false);
  });

  it('fails closed outside a repository', async () => {
    process.env.REAL_SPAWN = '1';
    process.env.GIT_CEILING_DIRECTORIES = tmpdir();
    try {
      expect(await isGitConfigTrusted(dir)).toBe(false);
    } finally {
      delete process.env.GIT_CEILING_DIRECTORIES;
    }
  });
});

describe('hasGitDir', () => {
  it('finds a .git directory or file in the root or a parent, and false when none exists', async () => {
    const deep = join(dir, 'a', 'b');
    await mkdir(deep, { recursive: true });
    expect(hasGitDir(deep)).toBe(false);
    await mkdir(join(dir, 'a', '.git'));
    expect(hasGitDir(deep)).toBe(true);
    expect(hasGitDir(join(dir, 'a'))).toBe(true);
    expect(hasGitDir(dir)).toBe(false);
    await writeFile(join(dir, '.git'), 'gitdir: /elsewhere\n');
    expect(hasGitDir(dir)).toBe(true);
    expect((await readFile(join(dir, '.git'), 'utf8')).length).toBeGreaterThan(0);
  });
});
