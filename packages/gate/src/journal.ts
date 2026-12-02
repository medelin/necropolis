// SPDX-License-Identifier: AGPL-3.0-only
// `gate journal-entry`: the report-on-stop hook (assumption A6, verified for the `Stop`
// command hook on kiro-cli 3.8.1). The verified `Stop` event carries only `session_id`,
// `hook_event_name` and `cwd`: no prompt, tool list or surface. The entry is therefore
// derived by the hook itself: an ISO timestamp, a short session id prefix, the surface
// (from the presence of KIRO_SESSION_ID / KIRO_CHAT_LOG_FILE, never their values), the
// files changed in the working tree since the last commit (`git status`), and the tasks
// whose checkbox went `[ ]` -> `[x]` since HEAD. A turn with neither a changed file nor a
// completed task appends nothing (no entry, no file). The raw event and environment values
// are never written. Git runs only in the trusted workspace root (ctx.cwd) or a directory
// inside it, and only through the hardened helper in git.ts; an event cwd that resolves
// elsewhere skips the git-derived sections. Before any `git status` or `git show`, the
// repository-local configuration is listed for command-bearing keys (filters, textconv,
// sshCommand, includes ...); if the listing finds one or fails, git is not used further and one
// "skipped" entry is appended instead (Req 9.12 to 9.16). No git executable (ENOENT), no .git up
// the tree, or an event cwd outside the workspace append nothing. The journal is append-only
// (Req 9.4) and gets a title line when missing (Req 9.5). The command always exits 0.
//
// Opt-in `--record-event <path>` (or NECROPOLIS_RECORD_STOP_EVENT=<path>) writes a
// sanitised "event shape". The committed hook never uses it.

import { appendFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { Clock } from '@necropolis/core';
import type { Ctx } from './cli.js';
import { GIT_CALL_TIMEOUT_MS, hasGitDir, runGit, runGitResult, untrustedGitConfigKeys } from './git.js';

export const JOURNAL_TITLE = '# Kiro Journal\n\n';
export const DEFAULT_JOURNAL_PATH = 'docs/kiro-journal.md';
export const RECORD_ENV_VAR = 'NECROPOLIS_RECORD_STOP_EVENT';

export const MAX_FILES = 20;
export const MAX_NAME = 120;
export const MAX_TASKS = 10;
export const MAX_TITLE = 80;
export { GIT_CALL_TIMEOUT_MS };
export const GIT_TOTAL_BUDGET_MS = 7000;
const SESSION_PREFIX = 8;

const MAX_STRING = 200;
const MAX_DEPTH = 20;
const MIN_ENV_VALUE = 8;
const SENSITIVE_KEY = /token|secret|key|password|auth|credential/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f]/g;
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
const TASKS_PATH = /^\.kiro\/specs\/([^/]+)\/tasks\.md$/;
const TASK_LINE = /^\s*- \[([ xX~-])\]\s+(\d+(?:\.\d+)*)\.?\s+(.*)$/;

/** Runs `git <args>` in `cwd` and returns stdout. Rejects on any failure (missing git, not a repo, timeout). */
export type GitRunner = (args: string[], cwd: string) => Promise<string>;

/**
 * Lists the command-bearing keys of the local git configuration. Resolves with `[]` when there
 * is none and throws `GitConfigCheckError` when the listing fails (Req 9.12, 9.14).
 */
export type ConfigCheck = (cwd: string) => Promise<string[]>;

/** The real git access: the hardened helper, with one total time budget shared by every call of the hook. */
export function makeGitBudget(): { run: GitRunner; config: ConfigCheck } {
  const deadline = Date.now() + GIT_TOTAL_BUDGET_MS;
  const slice = (): number => {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('git time budget exhausted');
    return Math.min(GIT_CALL_TIMEOUT_MS, left);
  };
  return {
    run: async (args, cwd) => runGit(args, cwd, slice()),
    config: async (cwd) => untrustedGitConfigKeys(cwd, slice(), runGitResult),
  };
}

/** The real runner: the hardened git helper plus a total time budget for the whole hook. */
export function makeGitRunner(): GitRunner {
  return makeGitBudget().run;
}

export const GIT_SKIPPED_LINE = 'Git information skipped: the repository configuration is not trusted.';

export function stripControl(text: string): string {
  return text.replace(CONTROL, '');
}

function cap(text: string, max: number): string {
  const clean = stripControl(text);
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export interface TurnFacts {
  files: string[];
  tasks: { spec: string; id: string; title: string }[];
}

/** Parse `git status --porcelain=v1 -z`: `XY path\0`, and `XY new\0old\0` for renames and copies. */
export function parsePorcelainZ(out: string): string[] {
  const parts = out.split('\0');
  const names: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i] as string;
    if (rec.length < 4) continue;
    const x = rec[0];
    const y = rec[1];
    names.push(rec.slice(3));
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') i++; // skip the original name
  }
  return names;
}

function parseTasks(text: string): Map<string, { checked: boolean; title: string }> {
  const map = new Map<string, { checked: boolean; title: string }>();
  for (const line of text.split(/\r?\n/)) {
    const m = TASK_LINE.exec(line);
    if (m) map.set(m[2] as string, { checked: m[1] === 'x' || m[1] === 'X', title: m[3] as string });
  }
  return map;
}

/** Tasks checked now that were not checked in `before`. An un-checked task reports nothing. */
export function completedTasks(before: string | null, after: string): { id: string; title: string }[] {
  const old = before === null ? new Map() : parseTasks(before);
  const done: { id: string; title: string }[] = [];
  for (const [id, t] of parseTasks(after)) {
    if (t.checked && old.get(id)?.checked !== true) done.push({ id, title: t.title });
  }
  return done;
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
 * The directory git may run in, or `null` to skip git. `trusted` is the directory the hook
 * process runs in (ctx.cwd), never a value from the event. A missing or non-string event cwd
 * means the trusted root; otherwise the event cwd must resolve (symlinks followed, `..`
 * normalised) to the trusted root or a directory inside it.
 */
export async function trustedGitCwd(eventCwd: unknown, trusted: string): Promise<string | null> {
  const root = await realDir(trusted);
  if (root === null) return null;
  if (typeof eventCwd !== 'string') return root;
  const target = await realDir(resolve(root, eventCwd));
  if (target === null) return null;
  const rel = relative(root, target);
  if (rel === '') return target;
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return target;
}

/** Collect the facts about the turn from git. Rejects when git is unavailable. */
export async function collectFacts(git: GitRunner, cwd: string, journalPath: string): Promise<TurnFacts> {
  const root = (await git(['rev-parse', '--show-toplevel'], cwd)).replace(/\r?\n$/, '');
  const status = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all'], cwd);
  const journalRel = relative(resolve(root), resolve(journalPath)).split(sep).join('/');
  const all = parsePorcelainZ(status).filter((n) => n !== journalRel);

  const tasks: TurnFacts['tasks'] = [];
  for (const name of all) {
    const m = TASKS_PATH.exec(name);
    if (!m) continue;
    let after: string;
    try {
      after = await readFile(resolve(root, name), 'utf8');
    } catch {
      continue; // deleted file: no progress
    }
    let before: string | null = null;
    try {
      before = await git(['show', `HEAD:${name}`], root);
    } catch {
      before = null; // untracked or no commit yet
    }
    for (const t of completedTasks(before, after)) tasks.push({ spec: m[1] as string, ...t });
  }
  return { files: all, tasks };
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

/** The entry for a turn whose git facts were skipped because the repository configuration is not trusted (Req 9.16). */
export function formatSkippedEntry(
  clock: Clock,
  sessionId: unknown,
  env: Record<string, string | undefined>,
): string {
  const { heading, session } = entryHeader(clock, sessionId, env);
  return [heading, '', `- **Session:** ${session}`, `- ${GIT_SKIPPED_LINE}`, '', ''].join('\n');
}

/** Render one entry, or `null` when the turn changed no file and completed no task. */
export function formatEntry(
  clock: Clock,
  facts: TurnFacts,
  sessionId: unknown,
  env: Record<string, string | undefined>,
): string | null {
  if (facts.files.length === 0 && facts.tasks.length === 0) return null;
  const { heading, session } = entryHeader(clock, sessionId, env);

  const shownTasks = facts.tasks.slice(0, MAX_TASKS).map(
    (t) => `${cap(t.spec, MAX_NAME)} / ${cap(t.id, 20)} ${cap(t.title, MAX_TITLE)}`,
  );
  const moreTasks = facts.tasks.length - shownTasks.length;
  const taskText = shownTasks.length === 0 ? 'unknown' : shownTasks.join('; ') + (moreTasks > 0 ? ` (+${moreTasks} more)` : '');

  const shownFiles = facts.files.slice(0, MAX_FILES).map((n) => `\`${cap(n.replace(/`/g, "'"), MAX_NAME)}\``);
  const moreFiles = facts.files.length - shownFiles.length;
  const fileText =
    shownFiles.length === 0 ? 'none' : shownFiles.join(', ') + (moreFiles > 0 ? ` (+${moreFiles} more)` : '');

  return [
    heading,
    '',
    `- **Session:** ${session}`,
    `- **Spec / task completed:** ${taskText}`,
    `- **Files changed since last commit:** ${fileText}`,
    '',
    '',
  ].join('\n');
}

/** Append one entry; create the file with its title line first when it does not exist. */
export async function appendJournalEntry(journalPath: string, entry: string): Promise<void> {
  await mkdir(dirname(journalPath), { recursive: true });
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
  git?: GitRunner,
  configCheck?: ConfigCheck,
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
      // malformed stdin: no event fields, the git facts still apply
    }
    const fields = typeof event === 'object' && event !== null ? (event as Record<string, unknown>) : {};
    const cwd = await trustedGitCwd(fields.cwd, ctx.cwd ?? process.cwd());
    if (cwd === null) {
      note('journal-entry: event cwd is outside the workspace; git was not run');
      return 0;
    }
    const root = await realDir(ctx.cwd ?? process.cwd());
    if (root === null || !hasGitDir(root)) {
      note('journal-entry: no .git in the workspace root or a parent; git was not run');
      return 0;
    }
    const budget = git === undefined || configCheck === undefined ? makeGitBudget() : null;
    const runner = git ?? (budget as ReturnType<typeof makeGitBudget>).run;
    const check = configCheck ?? (budget as ReturnType<typeof makeGitBudget>).config;
    // Req 9.12 to 9.16: no other git process starts until the local configuration is known to be clean.
    let untrusted: boolean;
    try {
      untrusted = (await check(cwd)).length > 0;
    } catch (e) {
      if ((e as { reason?: unknown } | null)?.reason === 'spawn' && (e as { errno?: unknown }).errno === 'ENOENT') {
        note('journal-entry: git was not found; nothing appended');
        return 0;
      }
      untrusted = true;
    }
    if (untrusted) {
      await appendJournalEntry(journalPath, formatSkippedEntry(clock, fields.session_id, env));
      return 0;
    }
    const facts = await collectFacts(runner, cwd, journalPath);
    const entry = formatEntry(clock, facts, fields.session_id, env);
    if (entry !== null) await appendJournalEntry(journalPath, entry);
  } catch {
    note('journal-entry: no entry appended (git unavailable or the journal could not be written)');
  }
  return 0;
}
