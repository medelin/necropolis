// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from './cli.js';
import {
  formatEntry,
  lastEntryTime,
  LOOK_BACK_MS,
  MAX_FILES,
  MAX_NAME,
  sanitiseEvent,
  trustedRoot,
  type TurnFacts,
} from './journal.js';

const FIXTURE_EVENT = fileURLToPath(new URL('../../../fixtures/hooks/stop-event.json', import.meta.url));
const NOW = Date.UTC(2026, 11, 2, 14, 3, 11);
const clock = { now: () => NOW };
const KIRO_ENV = { KIRO_SESSION_ID: 'present' };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'necropolis-journal-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A minimal repository layout made by plain file writes: no git binary is involved. */
async function plainRepo(head = 'ref: refs/heads/main\n'): Promise<void> {
  await mkdir(join(dir, '.git'), { recursive: true });
  await writeFile(join(dir, '.git', 'HEAD'), head);
}

/** Write a workspace file whose modification time is `ageMs` before NOW. */
async function put(rel: string, content = 'x\n', ageMs = 60_000): Promise<void> {
  const path = join(dir, rel);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, content);
  const t = new Date(NOW - ageMs);
  await utimes(path, t, t);
}

async function run(
  stdin: string,
  extra: string[] = [],
  env: Record<string, string | undefined> = {},
): Promise<{ code: number; err: string }> {
  let err = '';
  const code = await runCli({
    argv: ['journal-entry', ...extra],
    env,
    clock,
    cwd: dir,
    readStdin: async () => stdin,
    stderr: (t) => void (err += t),
    stdout: () => undefined,
  });
  return { code, err };
}

const stopEvent = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ session_id: 'a1b2c3d4-e5f6-7890-abcd-ef0123456789', hook_event_name: 'Stop', cwd: dir, ...extra });

const journalFile = (): string => join(dir, 'docs', 'kiro-journal.md');
const readJournal = (): Promise<string> => readFile(journalFile(), 'utf8');

describe('journal-entry from plain files', () => {
  it('appends nothing and creates no file for an idle turn', async () => {
    await plainRepo();
    await put('old.txt', 'x', 3 * 60 * 60 * 1000); // older than the 2 h look-back
    const r = await run(stopEvent());
    expect(r.code).toBe(0);
    expect(existsSync(journalFile())).toBe(false);
  });

  it('lists changed files, branch, session prefix and surface, and creates the title line', async () => {
    await plainRepo();
    await put('a.txt');
    await put('src/b.ts');
    const r = await run(stopEvent(), [], KIRO_ENV);
    expect(r.code).toBe(0);
    const text = await readJournal();
    expect(text.startsWith('# Kiro Journal\n\n## 2026-12-02T14:03:11.000Z — kiro-cli\n')).toBe(true);
    expect(text).toContain('- **Session:** a1b2c3d4');
    expect(text).toContain('- **Branch or commit:** main');
    expect(text).toContain('- **Spec task files changed:** none');
    expect(text).toContain('- **Files changed this session:** `a.txt`');
    expect(text).toContain('`src/b.ts`');
    expect(text).not.toContain('.git/HEAD');
  });

  it('writes surface unknown without a Kiro environment marker', async () => {
    await put('a.txt');
    await run(stopEvent());
    expect(await readJournal()).toContain('— unknown\n');
  });

  it('writes branch unknown when there is no .git', async () => {
    await put('a.txt');
    await run(stopEvent());
    expect(await readJournal()).toContain('- **Branch or commit:** unknown');
  });

  it('records the detached commit id', async () => {
    const id = 'ab'.repeat(20);
    await plainRepo(`${id}\n`);
    await put('a.txt');
    await run(stopEvent());
    expect(await readJournal()).toContain(`- **Branch or commit:** commit ${id}`);
  });

  it('lists the spec task files that changed, without task titles', async () => {
    await put('.kiro/specs/demo/tasks.md', '- [x] 1. Done thing\n');
    await put('.kiro/specs/other/tasks.md', '- [x] 1. Other thing\n');
    await put('.kiro/specs/other/design.md');
    await run(stopEvent());
    const text = await readJournal();
    expect(text).toContain('- **Spec task files changed:** demo, other');
    expect(text).not.toContain('Done thing');
    expect(text).not.toContain('Spec / task completed');
  });

  it('uses the previous entry timestamp as the window start', async () => {
    await mkdir(join(dir, 'docs'));
    const prev = new Date(NOW - 30 * 60 * 1000).toISOString();
    await writeFile(journalFile(), `# Kiro Journal\n\n## ${prev} — kiro-cli\n\n- **Session:** x\n\n`);
    await put('before.txt', 'x', 45 * 60 * 1000); // before the previous entry
    await put('after.txt', 'x', 10 * 60 * 1000);
    await run(stopEvent());
    const text = await readJournal();
    const entry = text.slice(text.lastIndexOf('## '));
    expect(entry).toContain('`after.txt`');
    expect(entry).not.toContain('before.txt');
  });

  it('uses the 2 hour look-back for the first entry', async () => {
    await put('in.txt', 'x', LOOK_BACK_MS - 60_000);
    await put('out.txt', 'x', LOOK_BACK_MS + 60_000);
    await run(stopEvent());
    const text = await readJournal();
    expect(text).toContain('`in.txt`');
    expect(text).not.toContain('out.txt');
  });

  it('excludes the journal file itself, so it does not trigger itself', async () => {
    await mkdir(join(dir, 'docs'));
    await writeFile(journalFile(), '# Kiro Journal\n\n');
    await run(stopEvent());
    expect(await readJournal()).toBe('# Kiro Journal\n\n');
  });

  it('skips .git, node_modules, dist, coverage and .cache', async () => {
    for (const d of ['.git', 'node_modules/x', 'dist', 'coverage', '.cache']) await put(`${d}/f.txt`);
    await put('keep.txt');
    await run(stopEvent());
    const text = await readJournal();
    expect(text).toContain('`keep.txt`');
    for (const d of ['node_modules', 'dist', 'coverage', '.cache', '.git/']) expect(text).not.toContain(d);
  });

  it('caps the number of files and the length of a name', async () => {
    for (let i = 0; i < 25; i++) await put(`f${String(i).padStart(2, '0')}.txt`);
    await put(`${'a'.repeat(200)}.txt`);
    await run(stopEvent());
    const text = await readJournal();
    expect(text).toContain('(+6 more)');
    expect(text).not.toContain('a'.repeat(MAX_NAME + 5));
    expect(text).toContain('a'.repeat(MAX_NAME));
  });

  it('strips control characters from file names', async () => {
    await put('bad\u001b[31mname\u0007.txt');
    await run(stopEvent());
    // eslint-disable-next-line no-control-regex
    expect(await readJournal()).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  });

  it('adds the incomplete line and still appends when a scan limit is reached', async () => {
    let deep = '';
    for (let i = 0; i < 12; i++) deep += `d${i}/`;
    await put('top.txt');
    await put(`${deep}leaf.txt`);
    await run(stopEvent());
    const text = await readJournal();
    expect(text).toContain('File list incomplete: scan limit reached.');
    expect(text).toContain('`top.txt`');
  });

  it('is append-only: earlier bytes stay unchanged', async () => {
    await put('a.txt');
    await run(stopEvent());
    const first = await readJournal();
    await put('b.txt', 'x', 1000);
    await run(stopEvent());
    expect((await readJournal()).startsWith(first)).toBe(true);
  });

  it('never writes an environment value or the raw event', async () => {
    await put('a.txt');
    const secret = 'sk-live-0123456789abcdef';
    await run(stopEvent({ prompt: 'topsecretprompt', extra: secret }), [], { KIRO_SESSION_ID: secret, TOKEN: secret });
    const text = await readJournal();
    expect(text).not.toContain(secret);
    expect(text).not.toContain('topsecretprompt');
    expect(text).not.toContain(dir);
  });

  it('uses the recorded fixture event: a session id that is not plain falls back to unknown', async () => {
    await put('a.txt');
    const raw = JSON.parse(await readFile(FIXTURE_EVENT, 'utf8')) as Record<string, unknown>;
    await run(JSON.stringify({ ...raw, cwd: dir, session_id: 'bad id!' }));
    expect(await readJournal()).toContain('- **Session:** unknown');
  });

  it('falls back when fields are missing or malformed, and exits 0 on malformed stdin', async () => {
    await put('a.txt');
    for (const stdin of ['', 'not json', '[]', '{"session_id":5,"cwd":7}']) {
      const r = await run(stdin);
      expect(r.code).toBe(0);
    }
    expect(await readJournal()).toContain('- **Session:** unknown');
  });

  it('exits 0 when the journal cannot be written', async () => {
    await put('a.txt');
    await writeFile(join(dir, 'docs'), 'blocker');
    const r = await run(stopEvent());
    expect(r.code).toBe(0);
  });

  it('refuses to append through a symlinked journal', async () => {
    await put('a.txt');
    const outside = await mkdtemp(join(tmpdir(), 'necropolis-outside-'));
    try {
      await writeFile(join(outside, 'target.md'), 'untouched\n');
      await mkdir(join(dir, 'docs'));
      await symlink(join(outside, 'target.md'), journalFile());
      const r = await run(stopEvent());
      expect(r.code).toBe(0);
      expect(await readFile(join(outside, 'target.md'), 'utf8')).toBe('untouched\n');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe('journal-entry event cwd (comparison only)', () => {
  it('appends nothing for a cwd outside the workspace, "..", a missing path or a NUL byte', async () => {
    await put('a.txt');
    const outside = await mkdtemp(join(tmpdir(), 'necropolis-outside-'));
    try {
      for (const cwd of [outside, '/', '..', join(dir, 'missing'), `${dir}\0x`]) {
        const r = await run(stopEvent({ cwd }));
        expect(r.code).toBe(0);
      }
      expect(existsSync(journalFile())).toBe(false);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('appends nothing for a symlink inside the workspace that points outside', async () => {
    await put('a.txt');
    const outside = await mkdtemp(join(tmpdir(), 'necropolis-outside-'));
    try {
      await symlink(outside, join(dir, 'link'));
      await run(stopEvent({ cwd: join(dir, 'link') }));
      expect(existsSync(journalFile())).toBe(false);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('accepts a subdirectory, and a missing or non-string cwd, but always reads the trusted root', async () => {
    await put('a.txt');
    await put('sub/inner.txt');
    expect(await trustedRoot(join(dir, 'sub'), dir)).toBe(await trustedRoot(undefined, dir));
    expect(await trustedRoot(42, dir)).not.toBeNull();
    await run(stopEvent({ cwd: join(dir, 'sub') }));
    const text = await readJournal();
    expect(text).toContain('`a.txt`');
    expect(text).toContain('`sub/inner.txt`');
  });
});

describe('pure helpers', () => {
  const facts = (over: Partial<TurnFacts> = {}): TurnFacts => ({
    files: ['a'],
    totalFiles: 1,
    specs: [],
    head: { kind: 'unknown' },
    incomplete: false,
    ...over,
  });

  it('formatEntry returns null for an idle turn', () => {
    expect(formatEntry(clock, facts({ files: [], totalFiles: 0 }), 's', {})).toBeNull();
  });

  it('lastEntryTime takes the last strictly valid heading not after now', () => {
    const t = (ms: number): string => new Date(ms).toISOString();
    const tail = `## ${t(NOW - 5000)} — kiro-cli\n## ${t(NOW - 1000)}\n## ${t(NOW + 5000)} — x\n## 2026-13-45T99:00:00.000Z\n## junk\n`;
    expect(lastEntryTime(tail, NOW)).toBe(NOW - 1000);
    expect(lastEntryTime('no headings', NOW)).toBeNull();
  });

  it('formatEntry never emits a control character or more than the caps for arbitrary names', () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { maxLength: 60 }), fc.array(fc.string(), { maxLength: 30 }), (files, specs) => {
        const out = formatEntry(clock, facts({ files, totalFiles: files.length + 1, specs }), 'x', {}) as string;
        // eslint-disable-next-line no-control-regex
        expect(out).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
        const line = out.split('\n').find((l) => l.startsWith('- **Files changed')) as string;
        expect((line.match(/`[^`]*`/g) ?? []).length).toBeLessThanOrEqual(MAX_FILES);
      }),
      { numRuns: 100 },
    );
  });
});

describe('--record-event and NECROPOLIS_RECORD_STOP_EVENT', () => {
  const recorded = async (name = 'rec.json'): Promise<Record<string, unknown>> =>
    JSON.parse(await readFile(join(dir, name), 'utf8')) as Record<string, unknown>;

  it('records nothing by default', async () => {
    await run('{"a":1}');
    expect(existsSync(join(dir, 'rec.json'))).toBe(false);
    expect(existsSync(join(dir, 'fixtures'))).toBe(false);
  });

  it('wraps the sanitised event in an envelope', async () => {
    await run('{"hook_event_name":"stop","n":3}', ['--record-event', join(dir, 'rec.json')]);
    expect(await recorded()).toEqual({
      capturedAt: '2026-12-02T14:03:11.000Z',
      kiroVersion: 'unknown',
      event: { hook_event_name: 'stop', n: 3 },
    });
  });

  it('truncates strings to 200 chars and strips control characters', async () => {
    const long = 'x'.repeat(500);
    await run(JSON.stringify({ s: long, c: 'a\u0000b\u001b[31mc\nd\u007fe', nested: [{ t: long }] }), [
      '--record-event',
      join(dir, 'rec.json'),
    ]);
    const ev = (await recorded()).event as { s: string; c: string; nested: { t: string }[] };
    expect(ev.s).toHaveLength(200);
    expect(ev.nested[0]?.t).toHaveLength(200);
    expect(ev.c).toBe('ab[31mcde');
  });

  it('redacts sensitive key names and env values', async () => {
    const secret = 'hunter2hunter2';
    await run(
      JSON.stringify({
        apiToken: 'abc',
        Client_Secret: { deep: 1 },
        ssh_key: 'k',
        password: 'p',
        Authorization: 'Bearer z',
        credentials: 'c',
        text: `prefix ${secret} suffix`,
        short: 'abc1234',
        ok: 'fine',
      }),
      ['--record-event', join(dir, 'rec.json')],
      { SECRET_VAR: secret, SHORT: 'abc1234' },
    );
    const ev = (await recorded()).event as Record<string, unknown>;
    expect(ev).toEqual({
      apiToken: '[redacted]',
      Client_Secret: '[redacted]',
      ssh_key: '[redacted]',
      password: '[redacted]',
      Authorization: '[redacted]',
      credentials: '[redacted]',
      text: '[env-redacted]',
      short: 'abc1234',
      ok: 'fine',
    });
    expect(await readFile(join(dir, 'rec.json'), 'utf8')).not.toContain(secret);
  });

  it('records a marker when stdin is not JSON', async () => {
    await run('not json', ['--record-event', join(dir, 'rec.json')]);
    expect(await recorded()).toEqual({
      capturedAt: '2026-12-02T14:03:11.000Z',
      unparseable: true,
      length: 8,
    });
  });

  it('ignores the flag without a path, with a stderr Note, and still exits 0', async () => {
    const r = await run('{}', ['--record-event']);
    expect(r.code).toBe(0);
    expect(r.err).toContain('--record-event needs a path');
  });

  it('honours the environment variable only when non-empty', async () => {
    await run('{"a":1}', [], { NECROPOLIS_RECORD_STOP_EVENT: join(dir, 'rec.json') });
    expect((await recorded()).event).toEqual({ a: 1 });
    await rm(join(dir, 'rec.json'));
    await run('{"a":1}', [], { NECROPOLIS_RECORD_STOP_EVENT: '' });
    expect(existsSync(join(dir, 'rec.json'))).toBe(false);
  });

  it('records even when the journal append fails, and a recording failure keeps exit 0', async () => {
    await writeFile(join(dir, 'docs'), 'blocker');
    const ok = await run('{"a":1}', ['--record-event', join(dir, 'rec.json')]);
    expect(ok.code).toBe(0);
    expect((await recorded()).event).toEqual({ a: 1 });
    const bad = await run('{}', ['--record-event', join(dir, 'docs', 'x', 'rec.json')]);
    expect(bad.code).toBe(0);
    expect(bad.err).toContain('could not record');
  });

  it('keeps a __proto__ key as data', () => {
    const out = JSON.parse(sanitiseEvent('{"__proto__":{"a":"b"}}', {}, clock)) as { event: object };
    expect(Object.keys(out.event)).toEqual(['__proto__']);
  });

  it('never exceeds 200 chars per string for arbitrary input', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        const text = sanitiseEvent(JSON.stringify(v), {}, clock);
        const walk = (x: unknown): void => {
          if (typeof x === 'string') expect(x.length).toBeLessThanOrEqual(200);
          else if (Array.isArray(x)) x.forEach(walk);
          else if (x && typeof x === 'object') Object.values(x).forEach(walk);
        };
        const env = (JSON.parse(text) as { event: unknown }).event;
        walk(env);
      }),
      { numRuns: 50 },
    );
  });
});
