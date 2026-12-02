// SPDX-License-Identifier: AGPL-3.0-only
// `gate hook-check`: the Kiro PreToolUse hook entry. Reads one hook-event JSON object
// from stdin and decides. Exit 2 is the only code that blocks a tool call, so this
// subcommand returns 0 or 2 and never 1 (Req 8.2-8.5, 8.7).
//
// The command line is only ever text: it is parsed, never put in a shell or argv.
// Only the light, pure parser is imported statically. The Core, the file cache and
// the network code load (dynamic import) only when the line holds an install command.

import type { Ctx } from './cli.js';
import { parseCommandLine } from './parse-command.js';
import type { CoreDeps } from '@necropolis/core';
import type { GateResult } from './types.js';

type RunGate = (commandLine: string, deps: CoreDeps) => Promise<GateResult>;

export interface HookCheckSeams {
  /** Replaces the dynamic load of gate.js. Tests use it to inject a load failure. */
  loadRunGate?: () => Promise<RunGate>;
  /** Overall deadline for the registry work, in ms. Default 10 s, under the 15 s hook timeout. */
  deadlineMs?: number;
}

/** Overall deadline of the hook-check path (the hook timeout is 15 s). */
export const HOOK_DEADLINE_MS = 10_000;

function lines(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface HookInput {
  commandLine: string;
  /** Working directory: tool_input.cwd, else the top-level cwd. Not used for lookups today. */
  cwd: string | undefined;
}

/** Returns the extracted input, or a Note text when the event is unusable. */
export function readHookEvent(stdin: string): HookInput | { note: string } {
  let event: unknown;
  try {
    event = JSON.parse(stdin);
  } catch {
    return { note: 'hook input is not valid JSON; install not checked' };
  }
  if (!isRecord(event)) return { note: 'hook input is not a JSON object; install not checked' };
  const toolInput = event['tool_input'];
  if (!isRecord(toolInput) || typeof toolInput['command'] !== 'string') {
    return { note: 'hook event has no command string in tool_input.command; install not checked' };
  }
  const own = toolInput['cwd'];
  const top = event['cwd'];
  const cwd = typeof own === 'string' ? own : typeof top === 'string' ? top : undefined;
  return { commandLine: toolInput['command'], cwd };
}

export async function runHookCheck(ctx: Ctx, seams?: HookCheckSeams): Promise<number> {
  try {
    const input = readHookEvent(await ctx.readStdin());
    if ('note' in input) {
      ctx.err(lines(`necropolis: ${input.note}`));
      return 0;
    }
    const parsed = parseCommandLine(input.commandLine);
    if (parsed.requests.length === 0 && parsed.notes.length === 0) return 0;

    const loadRunGate: () => Promise<RunGate> =
      seams?.loadRunGate ?? (async () => (await import('./gate.js')).runGate);
    const runGate = await loadRunGate();
    const deps = await ctx.deps();
    // Fail open on a slow registry: after the deadline, cancel what is in flight and allow.
    const work = runGate(input.commandLine, deps);
    work.catch(() => {}); // a late rejection after the deadline is not an error
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), seams?.deadlineMs ?? HOOK_DEADLINE_MS);
    });
    const result = await Promise.race([work, deadline]);
    clearTimeout(timer);
    if (result === 'timeout') {
      (deps as { abort?: () => void }).abort?.();
      ctx.err(lines('necropolis: registry lookup timed out (no signal); install not checked, allowed'));
      return 0;
    }
    const { renderAllowNotes, renderBlockMessage } = await import('./render.js');
    if (result.verdict === 'block') {
      ctx.err(lines(renderBlockMessage(result)));
      return 2;
    }
    const notes = renderAllowNotes(result);
    if (notes) ctx.err(lines(notes));
    return 0;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    try {
      ctx.err(lines(`necropolis: internal error, install not checked: ${message}`));
    } catch {
      // nothing left to report to
    }
    return 0;
  }
}

export async function hookCheck(ctx: Ctx): Promise<number> {
  return runHookCheck(ctx);
}
