// SPDX-License-Identifier: AGPL-3.0-only
// Req 9.11.9: repositories whose configuration would make git run a program. The hook must
// produce its entry without starting any process, so no marker file is ever created.

import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NAMES = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'] as const;
const spies = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<Record<string, (...a: unknown[]) => unknown>>();
  const wrapped: Record<string, unknown> = { ...actual };
  for (const n of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    spies[n] = vi.fn(actual[n] as (...a: unknown[]) => unknown);
    wrapped[n] = spies[n];
  }
  return { ...wrapped, default: wrapped };
});

import * as childProcess from 'node:child_process';
import { runCli } from './cli.js';

const NOW = Date.UTC(2026, 11, 2, 14, 3, 11);
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'necropolis-noexec-'));
  for (const n of NAMES) spies[n]?.mockClear();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const marker = (name: string): string => join(dir, name);
async function script(name: string): Promise<string> {
  const path = join(dir, `${name}.sh`);
  await writeFile(path, `#!/bin/sh\ntouch '${marker(`${name}.marker`)}'\n`);
  await chmod(path, 0o755);
  return path;
}

async function baseRepo(config: string, extra: Record<string, string> = {}): Promise<void> {
  await mkdir(join(dir, '.git'), { recursive: true });
  await writeFile(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  await writeFile(join(dir, '.git', 'config'), config);
  for (const [rel, content] of Object.entries(extra)) await writeFile(join(dir, rel), content);
  const t = new Date(NOW - 60_000);
  await writeFile(join(dir, 'changed.txt'), 'x\n');
  await utimes(join(dir, 'changed.txt'), t, t);
}

async function runHook(): Promise<string> {
  const code = await runCli({
    argv: ['journal-entry'],
    env: {},
    clock: { now: () => NOW },
    cwd: dir,
    readStdin: async () => JSON.stringify({ session_id: 'sess1234', hook_event_name: 'Stop', cwd: dir }),
    stderr: () => undefined,
    stdout: () => undefined,
  });
  expect(code).toBe(0);
  return readFile(join(dir, 'docs', 'kiro-journal.md'), 'utf8');
}

function expectNothingSpawned(): void {
  for (const n of NAMES) expect(spies[n], n).toBeDefined();
  for (const n of NAMES) expect(spies[n]?.mock.calls.length, n).toBe(0);
}

describe('journal-entry starts no process for a hostile repository configuration', () => {
  it('core.fsmonitor pointing at a script', async () => {
    const fsmonitor = await script('fsmonitor');
    await baseRepo(`[core]\n\trepositoryformatversion = 0\n\tfsmonitor = ${fsmonitor}\n`);
    const text = await runHook();
    expect(text).toContain('`changed.txt`');
    expect(text).toContain('- **Branch or commit:** main');
    expectNothingSpawned();
    expect(existsSync(marker('fsmonitor.marker'))).toBe(false);
  });

  it('a clean filter applied through .gitattributes', async () => {
    const filter = await script('clean');
    await baseRepo(`[filter "evil"]\n\tclean = ${filter}\n\tsmudge = ${filter}\n\tprocess = ${filter}\n`, {
      '.gitattributes': '* filter=evil\n',
    });
    const text = await runHook();
    expect(text).toContain('`changed.txt`');
    expectNothingSpawned();
    expect(existsSync(marker('clean.marker'))).toBe(false);
  });

  it('extensions.worktreeConfig with a config.worktree that sets a command-bearing key', async () => {
    const fsmonitor = await script('worktree');
    const ssh = await script('ssh');
    await baseRepo('[core]\n\trepositoryformatversion = 1\n[extensions]\n\tworktreeConfig = true\n');
    await writeFile(
      join(dir, '.git', 'config.worktree'),
      `[core]\n\tfsmonitor = ${fsmonitor}\n\tsshCommand = ${ssh}\n\thooksPath = ${dir}\n`,
    );
    const text = await runHook();
    expect(text).toContain('`changed.txt`');
    expectNothingSpawned();
    expect(existsSync(marker('worktree.marker'))).toBe(false);
    expect(existsSync(marker('ssh.marker'))).toBe(false);
  });

  it('the deps-gate hook path (hook-check) starts no process either', async () => {
    let out = '';
    const code = await runCli({
      argv: ['hook-check'],
      env: {},
      cwd: dir,
      readStdin: async () =>
        JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'execute_bash', tool_input: { command: 'ls -la' }, cwd: dir }),
      stderr: (t) => void (out += t),
      stdout: () => undefined,
    });
    expect(code).toBe(0);
    expectNothingSpawned();
  });

  it('the spies are live: a wrapped call is counted', async () => {
    childProcess.spawnSync(process.execPath, ['-e', '0']);
    expect(spies.spawnSync?.mock.calls.length).toBe(1);
  });
});
