// SPDX-License-Identifier: AGPL-3.0-only
// The only place in the gate package that starts git. A repository can carry its own
// configuration (core.fsmonitor, core.hooksPath, external diff, pager) that runs commands,
// so every call goes through `runGit`: hardening arguments before the subcommand, a minimal
// environment, no shell, and a short timeout after which the process is killed.

import { spawn } from 'node:child_process';

export const GIT_CALL_TIMEOUT_MS = 3000;
const MAX_OUTPUT = 8 * 1024 * 1024;

/** Placed before the subcommand on every invocation. */
export const GIT_HARDENING_ARGS: readonly string[] = [
  '--no-optional-locks',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'diff.external=',
  '-c',
  'core.pager=cat',
];

/** The whole environment of a git child: PATH plus three fixed values. Nothing else is inherited. */
export function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
  };
  const path = process.env.PATH;
  if (path !== undefined) env.PATH = path;
  return env;
}

/** Runs `git <hardening> <args>` in `cwd` and returns stdout. Rejects on failure, output overflow or timeout. */
export function runGit(args: string[], cwd: string, timeoutMs: number = GIT_CALL_TIMEOUT_MS): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let size = 0;
    let child: ReturnType<typeof spawn>;
    const finish = (err: Error | null, value = ''): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        try {
          child?.kill('SIGKILL');
        } catch {
          // already gone
        }
        child?.stdout?.destroy();
        child?.stderr?.destroy();
        reject(err);
      } else {
        resolve(value);
      }
    };
    const timer = setTimeout(() => finish(new Error('git timed out')), Math.max(1, timeoutMs));
    try {
      child = spawn('git', [...GIT_HARDENING_ARGS, ...args], {
        cwd,
        env: gitEnv(),
        shell: false,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch (e) {
      finish(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    child.stdout?.on('data', (b: Buffer) => {
      size += b.length;
      if (size > MAX_OUTPUT) finish(new Error('git output too large'));
      else chunks.push(b);
    });
    child.on('error', (e) => finish(e));
    child.on('close', (code) =>
      code === 0 ? finish(null, Buffer.concat(chunks).toString('utf8')) : finish(new Error(`git exited with ${code}`)),
    );
  });
}
