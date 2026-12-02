// SPDX-License-Identifier: AGPL-3.0-only
// `gate journal-entry`: the report-on-stop hook. The shape of the Stop event is NOT
// verified (A6), so no field of the event is read: every field is "unknown" (Req 9.3).
// The raw event and the environment are never written to the journal (Req 9.7).
// The journal is append-only (Req 9.4) and gets a title line when missing (Req 9.5).
// The command always exits 0.
//
// Opt-in `--record-event <path>` (or NECROPOLIS_RECORD_STOP_EVENT=<path>) writes a
// sanitised "event shape" for the manual capture in task 8.3. The committed hook never uses it.

import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Clock } from '@necropolis/core';
import type { Ctx } from './cli.js';

export const JOURNAL_TITLE = '# Kiro Journal\n\n';
export const DEFAULT_JOURNAL_PATH = 'docs/kiro-journal.md';
export const RECORD_ENV_VAR = 'NECROPOLIS_RECORD_STOP_EVENT';

const MAX_STRING = 200;
const MAX_DEPTH = 20;
const MIN_ENV_VALUE = 8;
const SENSITIVE_KEY = /token|secret|key|password|auth|credential/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f]/g;

/** One journal entry. Every field is "unknown" until task 8.3 verifies the Stop event. */
export function formatEntry(clock: Clock): string {
  const stamp = new Date(clock.now()).toISOString();
  return [
    `## ${stamp} — unknown`,
    '',
    '- **Spec / task:** unknown',
    '- **Prompt:** unknown',
    '- **Did:** unknown',
    '- **Follow-up:** unknown',
    '',
    '',
  ].join('\n');
}

/** Append one entry; create the file with its title line first when it does not exist. */
export async function appendJournalEntry(journalPath: string, clock: Clock): Promise<void> {
  await mkdir(dirname(journalPath), { recursive: true });
  try {
    await writeFile(journalPath, JOURNAL_TITLE, { flag: 'wx' });
  } catch (e) {
    if (!(e instanceof Error) || (e as { code?: unknown }).code !== 'EEXIST') throw e;
  }
  await appendFile(journalPath, formatEntry(clock), 'utf8');
}

function envSecrets(env: Record<string, string | undefined>): string[] {
  const values: string[] = [];
  for (const v of Object.values(env)) if (v !== undefined && v.length >= MIN_ENV_VALUE) values.push(v);
  return values;
}

function sanitiseValue(value: unknown, secrets: string[], depth: number): unknown {
  if (typeof value === 'string') {
    if (secrets.some((s) => value.includes(s))) return '[env-redacted]';
    const clean = value.replace(CONTROL, '');
    return clean.length > MAX_STRING ? clean.slice(0, MAX_STRING) : clean;
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) return value.map((v) => sanitiseValue(v, secrets, depth + 1));
  if (typeof value === 'object') {
    // Object.fromEntries defines own properties, so a "__proto__" key stays a plain key.
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SENSITIVE_KEY.test(k) ? '[redacted]' : sanitiseValue(v, secrets, depth + 1),
      ]),
    );
  }
  return null;
}

/** The recorded envelope: a sanitised event shape, or a marker when stdin is not JSON. */
export function sanitiseEvent(
  stdin: string,
  env: Record<string, string | undefined>,
  clock: Clock,
): string {
  const capturedAt = new Date(clock.now()).toISOString();
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdin);
  } catch {
    return `${JSON.stringify({ capturedAt, unparseable: true, length: stdin.length }, null, 2)}\n`;
  }
  const event = sanitiseValue(parsed, envSecrets(env), 0);
  return `${JSON.stringify({ capturedAt, kiroVersion: 'unknown', event }, null, 2)}\n`;
}

/** Returns the requested record path, `null` for none, or `''` for a flag without a path. */
function recordPath(args: string[], env: Record<string, string | undefined>): string | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--record-event') {
      const next = args[i + 1];
      return next === undefined || next === '' || next.startsWith('--') ? '' : next;
    }
    if (a.startsWith('--record-event=')) return a.slice('--record-event='.length);
  }
  const fromEnv = env[RECORD_ENV_VAR];
  return fromEnv !== undefined && fromEnv !== '' ? fromEnv : null;
}

function lines(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}

/**
 * `journalEntry` never throws and always returns 0. `journalPath` is a parameter
 * so tests use a temporary directory.
 */
export async function journalEntry(
  ctx: Ctx,
  journalPath: string = resolve(ctx.cwd ?? process.cwd(), DEFAULT_JOURNAL_PATH),
): Promise<number> {
  const note = (text: string): void => {
    try {
      ctx.err(lines(`necropolis: ${text}`));
    } catch {
      // nothing else to do
    }
  };
  const clock: Clock = ctx.clock ?? { now: () => Date.now() };
  const env = ctx.env ?? process.env;

  let stdin = '';
  try {
    stdin = await ctx.readStdin();
  } catch {
    // unreadable stdin is treated as empty
  }

  try {
    const target = recordPath(ctx.args, env);
    if (target === '') {
      note('journal-entry: --record-event needs a path (for example fixtures/hooks/stop-event.json); nothing recorded');
    } else if (target !== null) {
      try {
        const file = resolve(ctx.cwd ?? process.cwd(), target);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, sanitiseEvent(stdin, env, clock), 'utf8');
      } catch {
        note('journal-entry: could not record the event');
      }
    }
  } catch {
    note('journal-entry: could not record the event');
  }

  try {
    await appendJournalEntry(journalPath, clock);
  } catch {
    note('journal-entry: could not append to the journal');
  }
  return 0;
}
