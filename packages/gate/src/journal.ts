// SPDX-License-Identifier: AGPL-3.0-only
// `gate journal-entry`: the report-on-stop hook (assumption A6, verified for the `Stop`
// command hook on kiro-cli 3.8.1). The verified `Stop` event carries only `session_id`,
// `hook_event_name` and `cwd`: no prompt, tool list or surface. The entry is derived by the
// hook from files only. It RUNS NOTHING: no git, no other program (Req 9.11). A repository can
// carry configuration that makes git execute a program, so this code does not start one.
//
// Content of an entry: an ISO timestamp, a short session id prefix, the surface (from the
// presence of KIRO_SESSION_ID / KIRO_CHAT_LOG_FILE, never their values), the branch or commit
// read as plain text from `.git/HEAD` (head-reader.ts), the spec task files that changed, and
// the files modified since the previous entry (bounded-walk.ts). Task progress cannot be
// compared with the last commit without git, so completed-task titles are not recorded.
// A turn with no changed file appends nothing. The raw event and environment values are never
// written. The trusted root is the directory the hook runs in (ctx.cwd); the event `cwd` is
// only compared with it. The journal is append-only (Req 9.4) and gets a title line when
// missing (Req 9.5). The command always exits 0.
//
// Opt-in `--record-event <path>` (or NECROPOLIS_RECORD_STOP_EVENT=<path>) writes a
// sanitised "event shape". The committed hook never uses it.

import { appendFile, lstat, mkdir, open, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { Clock } from '@necropolis/core';
import type { Ctx } from './cli.js';
import { boundedWalk } from './bounded-walk.js';
import { readHead, type HeadInfo } from './head-reader.js';

export const JOURNAL_TITLE = '# Kiro Journal\n\n';
export const DEFAULT_JOURNAL_PATH = 'docs/kiro-journal.md';
export const RECORD_ENV_VAR = 'NECROPOLIS_RECORD_STOP_EVENT';

export const MAX_FILES = 20;
export const MAX_NAME = 120;
export const MAX_SPECS = 10;
export const MAX_SPEC_NAME = 80;
export const LOOK_BACK_MS = 2 * 60 * 60 * 1000;
export const JOURNAL_TAIL_BYTES = 64 * 1024;
export const INCOMPLETE_LINE = 'File list incomplete: scan limit reached.';
const SESSION_PREFIX = 8;

const MAX_STRING = 200;
const MAX_DEPTH = 20;
const MIN_ENV_VALUE = 8;
const SENSITIVE_KEY = /token|secret|key|password|auth|credential/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f]/g;
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
const TASKS_PATH = /^\.kiro\/specs\/([^/]+)\/tasks\.md$/;
const HEADING = /^## (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)(?: — .*)?$/;

export function stripControl(text: string): string {
  return text.replace(CONTROL, '');
}

function cap(text: string, max: number): string {
  const clean = stripControl(text);
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export interface TurnFacts {
  /** The first changed file names, sorted. */
  files: string[];
  /** Number of changed files, which may exceed `files.length`. */
  totalFiles: number;
  /** Names of the specs whose `tasks.md` changed. */
  specs: string[];
  head: HeadInfo;
  incomplete: boolean;
}

async function realDir(path: string): Promise<string | null> {
  if (path === '' || path.includes('\0')) return null;
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

/**
 * Whether the event `cwd` may be accepted. `trusted` is the directory the hook process runs in,
 * never a value from the event. The event cwd is only compared: a missing or non-string value
 * means the trusted root; otherwise it must resolve (symlinks followed, `..` normalised) to the
 * trusted root or a directory inside it. Returns the real trusted root or `null`.
 */
export async function trustedRoot(eventCwd: unknown, trusted: string): Promise<string | null> {
  const root = await realDir(trusted);
  if (root === null) return null;
  if (typeof eventCwd !== 'string') return root;
  const target = await realDir(resolve(root, eventCwd));
  if (target === null) return null;
  const rel = relative(root, target);
  if (rel === '') return root;
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return root;
}

/** The newest strictly valid heading timestamp (epoch ms) in the journal tail that is not after `nowMs`. */
export function lastEntryTime(tail: string, nowMs: number): number | null {
  let found: number | null = null;
  for (const line of tail.split('\n')) {
    const m = HEADING.exec(line);
    if (!m) continue;
    const ms = Date.parse(m[1] as string);
    if (Number.isNaN(ms) || new Date(ms).toISOString() !== m[1] || ms > nowMs) continue;
    found = ms;
  }
  return found;
}

async function readTail(path: string): Promise<string> {
  try {
    const st = await lstat(path);
    if (!st.isFile()) return '';
    const handle = await open(path, 'r');
    try {
      const size = Math.min(st.size, JOURNAL_TAIL_BYTES);
      const buf = Buffer.alloc(size);
      await handle.read(buf, 0, size, st.size - size);
      return buf.toString('utf8');
    } finally {
      await handle.close().catch(() => undefined);
    }
  } catch {
    return '';
  }
}

/** Start of the session window: the previous entry's timestamp, or the fixed look-back. */
export async function sessionStart(journalPath: string, nowMs: number): Promise<number> {
  const last = lastEntryTime(await readTail(journalPath), nowMs);
  return last ?? nowMs - LOOK_BACK_MS;
}

/** Collect the facts about the turn from the files of the trusted root. Runs nothing. */
export async function collectFacts(root: string, journalPath: string, sinceMs: number): Promise<TurnFacts> {
  const journalRel = relative(root, resolve(journalPath)).split(sep).join('/');
  const walk = await boundedWalk({
    root,
    sinceMs,
    excludeRel: journalRel,
    maxNames: MAX_FILES,
    tracked: { pattern: TASKS_PATH, max: MAX_SPECS },
  });
  const specs: string[] = [];
  for (const name of walk.tracked) {
    const m = TASKS_PATH.exec(name);
    if (m) specs.push(m[1] as string);
  }
  return {
    files: walk.names,
    totalFiles: walk.total,
    specs,
    head: await readHead(root),
    incomplete: walk.incomplete,
  };
}

function entryHeader(
  clock: Clock,
  sessionId: unknown,
  env: Record<string, string | undefined>,
): { heading: string; session: string } {
  const stamp = new Date(clock.now()).toISOString();
  const surface = env.KIRO_SESSION_ID || env.KIRO_CHAT_LOG_FILE ? 'kiro-cli' : 'unknown';
  const session =
    typeof sessionId === 'string' && SESSION_ID.test(sessionId) ? sessionId.slice(0, SESSION_PREFIX) : 'unknown';
  return { heading: `## ${stamp} — ${surface}`, session };
}

function headText(head: HeadInfo): string {
  if (head.kind === 'branch') return head.value;
  if (head.kind === 'commit') return `commit ${head.value}`;
  return 'unknown';
}

/** Render one entry, or `null` when the turn changed no file. */
export function formatEntry(
  clock: Clock,
  facts: TurnFacts,
  sessionId: unknown,
  env: Record<string, string | undefined>,
): string | null {
  if (facts.totalFiles === 0 && facts.files.length === 0) return null;
  const { heading, session } = entryHeader(clock, sessionId, env);

  const specs = facts.specs.slice(0, MAX_SPECS).map((s) => cap(s, MAX_SPEC_NAME));
  const specText = specs.length === 0 ? 'none' : specs.join(', ');

  const shownFiles = facts.files.slice(0, MAX_FILES).map((n) => `\`${cap(n.replace(/`/g, "'"), MAX_NAME)}\``);
  const moreFiles = Math.max(facts.totalFiles, facts.files.length) - shownFiles.length;
  const fileText = shownFiles.join(', ') + (moreFiles > 0 ? ` (+${moreFiles} more)` : '');

  return [
    heading,
    '',
    `- **Session:** ${session}`,
    `- **Branch or commit:** ${headText(facts.head)}`,
    `- **Spec task files changed:** ${specText}`,
    `- **Files changed this session:** ${fileText}`,
    ...(facts.incomplete ? [`- ${INCOMPLETE_LINE}`] : []),
    '',
    '',
  ].join('\n');
}

/** Append one entry; create the file with its title line first when it does not exist. */
export async function appendJournalEntry(journalPath: string, entry: string): Promise<void> {
  await mkdir(dirname(journalPath), { recursive: true });
  try {
    // A symlinked journal could redirect the append to another file: refuse it.
    if ((await lstat(journalPath)).isSymbolicLink()) throw new Error('journal is a symlink');
  } catch (e) {
    if ((e as { code?: unknown }).code !== 'ENOENT') throw e;
  }
  try {
    await writeFile(journalPath, JOURNAL_TITLE, { flag: 'wx' });
  } catch (e) {
    if (!(e instanceof Error) || (e as { code?: unknown }).code !== 'EEXIST') throw e;
  }
  // Keep a blank line before the entry when the file ends with a single newline (title only).
  const existing = await readFile(journalPath, 'utf8');
  const gap = existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  await appendFile(journalPath, gap + entry, 'utf8');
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
    let event: unknown = null;
    try {
      event = JSON.parse(stdin);
    } catch {
      // malformed stdin: no event fields, the file facts still apply
    }
    const fields = typeof event === 'object' && event !== null ? (event as Record<string, unknown>) : {};
    const root = await trustedRoot(fields.cwd, ctx.cwd ?? process.cwd());
    if (root === null) {
      note('journal-entry: event cwd is outside the workspace; nothing appended');
      return 0;
    }
    const nowMs = clock.now();
    const since = await sessionStart(journalPath, nowMs);
    const facts = await collectFacts(root, journalPath, since);
    const entry = formatEntry(clock, facts, fields.session_id, env);
    if (entry !== null) await appendJournalEntry(journalPath, entry);
  } catch {
    note('journal-entry: no entry appended (the journal could not be written)');
  }
  return 0;
}
