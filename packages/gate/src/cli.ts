// SPDX-License-Identifier: AGPL-3.0-only
// Gate command-line entry. `runCli` is injectable (argv, env, stdin, output, clock)
// so tests run it in-process; `main` wires it to the real process.
//
// Exit codes: 0 allow (Notes on stderr), 2 block, 1 usage error on a manual
// subcommand. An internal error is an allow with a Note and exit 0.
// New subcommands (hook-check, audit, journal-entry) register in SUBCOMMANDS.

import type { Clock, CoreDeps } from '@necropolis/core';
import type { GateResult } from './types.js';
import { hookCheck } from './hook-check.js';
import { auditCommand, AUDIT_USAGE } from './audit-cmd.js';

// gate.js, node-deps.js and render.js pull in the Core. They are imported
// dynamically, only on the paths that need them, so `hook-check` for a
// non-install command never loads the Core (the hook fires on every shell call).

export interface CliIo {
  argv: string[];
  env?: Record<string, string | undefined>;
  clock?: Clock;
  /** Returns all of stdin as text. Called only when no command line is given as an argument. */
  readStdin?: () => Promise<string>;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  cwd?: string;
}

export interface Ctx {
  args: string[];
  json: boolean;
  deps: (opts?: { requestTimeoutMs?: number }) => Promise<CoreDeps>;
  readStdin: () => Promise<string>;
  out: (text: string) => void;
  err: (text: string) => void;
  /** Injected environment, clock and working directory (used by journal-entry). */
  env?: Record<string, string | undefined>;
  clock?: Clock;
  cwd?: string;
}

export type Subcommand = (ctx: Ctx) => Promise<number>;

export const USAGE = [
  'usage:',
  '  gate "<command line>" [--json]       check the install commands inside a command line',
  '  echo "<command line>" | gate [--json] same, command line on stdin',
  '  gate check <pypi|npm> <name>[@version] [--json]',
  AUDIT_USAGE,
].join('\n');

const ECOSYSTEMS = new Set(['pypi', 'npm']);
// Characters that would let a manual `check` argument turn into more than one token.
const UNSAFE_ARG = /[\s'"`$;&|<>()\\\x00-\x1f]/;

function lines(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}

/** Print a verdict and return the exit code. Shared by every subcommand that produces a GateResult. */
async function emit(result: GateResult, ctx: Ctx): Promise<number> {
  const { renderAllowNotes, renderBlockMessage, renderJson } = await import('./render.js');
  if (ctx.json) ctx.out(lines(renderJson(result)));
  if (result.verdict === 'block') {
    const message = renderBlockMessage(result);
    if (message) ctx.err(lines(message));
    return 2;
  }
  const notes = renderAllowNotes(result);
  if (notes) ctx.err(lines(notes));
  return 0;
}

async function checkLine(commandLine: string, ctx: Ctx): Promise<number> {
  let result: GateResult;
  try {
    const { runGate } = await import('./gate.js');
    result = await runGate(commandLine, await ctx.deps());
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result = {
      verdict: 'allow',
      checks: [],
      notes: [{ text: `internal error, gate failed open: ${message}` }],
      internalError: message,
    };
  }
  return await emit(result, ctx);
}

function usageError(ctx: Ctx, why: string): number {
  ctx.err(lines(`${why}\n${USAGE}`));
  return 1;
}

const checkSubcommand: Subcommand = async (ctx) => {
  const [ecosystem, spec, ...extra] = ctx.args;
  if (ecosystem === undefined || !ECOSYSTEMS.has(ecosystem)) {
    return usageError(ctx, `gate check: ecosystem must be "pypi" or "npm"`);
  }
  if (spec === undefined || spec === '' || extra.length > 0) {
    return usageError(ctx, 'gate check: expected exactly one <name>[@version]');
  }
  if (UNSAFE_ARG.test(spec)) {
    return usageError(ctx, 'gate check: package argument contains characters that are not allowed');
  }
  const at = spec.lastIndexOf('@');
  const name = at > 0 ? spec.slice(0, at) : spec;
  const version = at > 0 ? spec.slice(at + 1) : undefined;
  if (name === '' || version === '') {
    return usageError(ctx, 'gate check: expected <name>[@version]');
  }
  // The text is only parsed, never executed (Req 1.13).
  const commandLine =
    ecosystem === 'pypi'
      ? `pip install ${name}${version !== undefined ? `==${version}` : ''}`
      : `npm install ${name}${version !== undefined ? `@${version}` : ''}`;
  return checkLine(commandLine, ctx);
};

const SUBCOMMANDS: Record<string, Subcommand> = {
  audit: auditCommand,
  check: checkSubcommand,
  'hook-check': hookCheck,
  // Always exits 0; reads only session_id and cwd of the Stop event (A6, verified).
  'journal-entry': async (ctx) => {
    const { journalEntry } = await import('./journal.js');
    return journalEntry(ctx);
  },
};

export async function runCli(io: CliIo): Promise<number> {
  const err = io.stderr ?? ((t: string) => void process.stderr.write(t));
  const out = io.stdout ?? ((t: string) => void process.stdout.write(t));
  const env = io.env ?? process.env;
  const positional = io.argv.filter((a) => a !== '--json');
  const json = positional.length !== io.argv.length;
  const readStdin = io.readStdin ?? readProcessStdin;
  const deps = async (opts?: { requestTimeoutMs?: number }): Promise<CoreDeps> => {
    const { makeNodeDeps } = await import('./node-deps.js');
    const nodeDeps = makeNodeDeps({
      env,
      ...(io.clock ? { clock: io.clock } : {}),
      ...(opts?.requestTimeoutMs !== undefined ? { requestTimeoutMs: opts.requestTimeoutMs } : {}),
    });
    for (const note of nodeDeps.notes) err(lines(`necropolis: ${note}`));
    return nodeDeps;
  };
  const ctx: Ctx = {
    args: positional,
    json,
    deps,
    readStdin,
    out,
    err,
    env,
    ...(io.clock ? { clock: io.clock } : {}),
    ...(io.cwd !== undefined ? { cwd: io.cwd } : {}),
  };

  try {
    const first = positional[0];
    if (first !== undefined) {
      const sub = Object.hasOwn(SUBCOMMANDS, first) ? SUBCOMMANDS[first] : undefined;
      if (sub) return await sub({ ...ctx, args: positional.slice(1) });
      return await checkLine(positional.join(' '), ctx);
    }
    const text = await readStdin();
    return await checkLine(text, ctx);
  } catch (e) {
    // Anything unexpected fails open (Req 4.3).
    const message = e instanceof Error ? e.message : String(e);
    err(lines(`necropolis: internal error, gate failed open: ${message}`));
    return 0;
  }
}

async function readProcessStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf-8');
}

/** Run against the real process. Sets the exit code instead of calling exit, so stderr is flushed. */
export async function main(): Promise<void> {
  process.exitCode = await runCli({ argv: process.argv.slice(2) });
}
