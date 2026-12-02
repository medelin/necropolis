// SPDX-License-Identifier: AGPL-3.0-only
// The only place in the gate package that starts git. A repository can carry its own
// configuration (core.fsmonitor, core.hooksPath, external diff, pager) that runs commands,
// so every call goes through `runGit`: hardening arguments before the subcommand, a minimal
// environment, no shell, and a short timeout after which the process is killed.

import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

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

/** Why a git call rejected. `errno` is the spawn error code (for example `ENOENT`). */
export type GitCallFailure = 'spawn' | 'timeout' | 'overflow';

// No parameter properties: the gate runs as TypeScript with type stripping only.
export class GitCallError extends Error {
  readonly reason: GitCallFailure;
  readonly errno?: string;
  constructor(message: string, reason: GitCallFailure, errno?: string) {
    super(message);
    this.name = 'GitCallError';
    this.reason = reason;
    if (errno !== undefined) this.errno = errno;
  }
}

export interface GitResult {
  code: number;
  stdout: string;
}

/**
 * Runs `git <hardening> <args>` in `cwd` and resolves with the exit code and stdout of the
 * child, whatever the code is. Rejects with a `GitCallError` on a spawn error, a timeout or an
 * output overflow. A child killed by a signal has no exit code and counts as code -1.
 */
export function runGitResult(
  args: string[],
  cwd: string,
  timeoutMs: number = GIT_CALL_TIMEOUT_MS,
): Promise<GitResult> {
  return new Promise<GitResult>((resolve, reject) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let size = 0;
    let child: ReturnType<typeof spawn> | undefined;
    const finish = (err: GitCallError | null, value?: GitResult): void => {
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
        resolve(value as GitResult);
      }
    };
    const timer = setTimeout(() => finish(new GitCallError('git timed out', 'timeout')), Math.max(1, timeoutMs));
    try {
      child = spawn('git', [...GIT_HARDENING_ARGS, ...args], {
        cwd,
        env: gitEnv(),
        shell: false,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch (e) {
      finish(spawnError(e));
      return;
    }
    child.stdout?.on('data', (b: Buffer) => {
      size += b.length;
      if (size > MAX_OUTPUT) finish(new GitCallError('git output too large', 'overflow'));
      else chunks.push(b);
    });
    child.on('error', (e) => finish(spawnError(e)));
    child.on('close', (code) => finish(null, { code: code ?? -1, stdout: Buffer.concat(chunks).toString('utf8') }));
  });
}

function spawnError(e: unknown): GitCallError {
  const message = e instanceof Error ? e.message : String(e);
  const errno = typeof (e as { code?: unknown } | null)?.code === 'string' ? (e as { code: string }).code : undefined;
  return new GitCallError(message, 'spawn', errno);
}

/** Runs `git <hardening> <args>` in `cwd` and returns stdout. Rejects on a non-zero exit, failure, output overflow or timeout. */
export async function runGit(args: string[], cwd: string, timeoutMs: number = GIT_CALL_TIMEOUT_MS): Promise<string> {
  const { code, stdout } = await runGitResult(args, cwd, timeoutMs);
  if (code !== 0) throw new Error(`git exited with ${code}`);
  return stdout;
}

/**
 * Keys of the repository-local configuration that can make git run a command: clean, smudge and
 * process filters, external diff drivers (textconv, command), `core.sshCommand`,
 * `core.alternateRefsCommand`, and includes (an included file could carry any of them). Git
 * lowercases section and variable names but keeps the case of a subsection (`filter.<name>`),
 * so the pattern is lower case here and the code re-check below is case-insensitive.
 */
export const GIT_CONFIG_DENY_REGEXP =
  '^(filter\\.|diff\\..*\\.(textconv|command)|core\\.(sshcommand|alternaterefscommand)|include\\.path$|includeif\\..*\\.path$)';

export type GitConfigCheckFailure = 'exit' | 'timeout' | 'overflow' | 'spawn';

/** The config listing could not be completed. `errno` is set for a spawn failure. */
export class GitConfigCheckError extends Error {
  readonly reason: GitConfigCheckFailure;
  readonly errno?: string;
  constructor(message: string, reason: GitConfigCheckFailure, errno?: string) {
    super(message);
    this.name = 'GitConfigCheckError';
    this.reason = reason;
    if (errno !== undefined) this.errno = errno;
  }
}

/** Same call shape as `runGitResult`, so tests and the hook budget can substitute it. */
export type GitResultRunner = (args: string[], cwd: string, timeoutMs?: number) => Promise<GitResult>;

/** The argument vector after the hardening arguments of the config listing. */
export const GIT_CONFIG_CHECK_ARGS: readonly string[] = [
  'config',
  '--local',
  '--name-only',
  '--get-regexp',
  GIT_CONFIG_DENY_REGEXP,
];

/**
 * Lists the command-bearing keys of the local configuration. Returns `[]` only for exit code 1
 * with empty output (git's "no match"). Every listed key is returned, because git already
 * filtered the output and any non-empty output is untrusted; the case-insensitive pattern is
 * what `isDeniedGitConfigKey` applies to a single key. Exit 0 with no output, exit 1 with
 * output, any other exit code, a spawn error, a timeout and an output overflow throw
 * `GitConfigCheckError`.
 */
export async function untrustedGitConfigKeys(
  cwd: string,
  timeoutMs: number = GIT_CALL_TIMEOUT_MS,
  runner: GitResultRunner = runGitResult,
): Promise<string[]> {
  let res: GitResult;
  try {
    res = await runner([...GIT_CONFIG_CHECK_ARGS], cwd, timeoutMs);
  } catch (e) {
    if (e instanceof GitCallError) throw new GitConfigCheckError(e.message, e.reason, e.errno);
    throw new GitConfigCheckError(e instanceof Error ? e.message : String(e), 'spawn');
  }
  const keys = res.stdout
    .split('\n')
    .map((k) => k.replace(/\r$/, ''))
    .filter((k) => k !== '');
  if (res.code === 0 && keys.length > 0) return keys;
  if (res.code === 1 && keys.length === 0) return [];
  throw new GitConfigCheckError(`git config check exited with ${res.code}`, 'exit');
}

/** Case-insensitive code re-check of one key against the deny pattern. */
export function isDeniedGitConfigKey(key: string): boolean {
  return new RegExp(GIT_CONFIG_DENY_REGEXP, 'i').test(key);
}

/** `true` only when the listing succeeded and found no command-bearing key. Every other outcome is `false`. */
export async function isGitConfigTrusted(
  cwd: string,
  timeoutMs: number = GIT_CALL_TIMEOUT_MS,
  runner: GitResultRunner = runGitResult,
): Promise<boolean> {
  try {
    return (await untrustedGitConfigKeys(cwd, timeoutMs, runner)).length === 0;
  } catch {
    return false;
  }
}

/** `true` when a `.git` file or directory exists in `root` or any parent. File-system lookup only, no git process. */
export function hasGitDir(root: string): boolean {
  let dir = resolve(root);
  for (;;) {
    try {
      statSync(join(dir, '.git'));
      return true;
    } catch {
      // not at this level
    }
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}
