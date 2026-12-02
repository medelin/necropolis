// SPDX-License-Identifier: AGPL-3.0-only
// journal-entry tests. Every file lives in a temporary directory (a temporary git
// repository where git state matters); the repository journal is never touched.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCli, type Ctx } from './cli.js';
import {
  completedTasks,
  formatEntry,
  journalEntry,
  MAX_FILES,
  MAX_NAME,
  parsePorcelainZ,
  sanitiseEvent,
  type GitRunner,
} from './journal.js';

const GATE = fileURLToPath(new URL('../bin/gate.js', import.meta.url));
const FIXTURE_EVENT = fileURLToPath(new URL('../../../fixtures/hooks/stop-event.json', import.meta.url));
const NOW = Date.UTC(2026, 11, 2, 14, 3, 11);
const clock = { now: () => NOW };
const KIRO_ENV = { KIRO_SESSION_ID: 'present' };

let dir: string;
let savedCeiling: string | undefined;
beforeAll(() => {
  // Keep git from discovering a repository above the temporary directories.
  savedCeiling = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = tmpdir();
});
afterAll(() => {
  if (savedCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
  else process.env.GIT_CEILING_DIRECTORIES = savedCeiling;
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'necropolis-journal-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

/** A temporary repository with one commit holding `base.txt` and a spec task list. */
async function initRepo(tasks = '- [ ] 1. First\n  - [ ] 1.1 Sub task\n- [ ] 2. Second\n'): Promise<void> {
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  await writeFile(join(dir, 'base.txt'), 'base\n');
  await mkdir(join(dir, '.kiro', 'specs', 'demo'), { recursive: true });
  await writeFile(join(dir, '.kiro', 'specs', 'demo', 'tasks.md'), tasks);
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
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

describe('journal-entry with a git working tree', () => {
  it('appends nothing and creates no file for an idle turn', async () => {
    await initRepo();
    const r = await run(stopEvent(), [], KIRO_ENV);
    expect(r.code).toBe(0);
    expect(existsSync(journalFile())).toBe(false);
    expect(existsSync(join(dir, 'docs'))).toBe(false);
  });

  it('lists changed files, session prefix and surface, and creates the title line', async () => {
    await initRepo();
    await writeFile(join(dir, 'base.txt'), 'changed\n');
    await writeFile(join(dir, 'new.txt'), 'new\n');
    const r = await run(stopEvent(), [], KIRO_ENV);
    expect(r.code).toBe(0);
    expect(await readJournal()).toBe(
      '# Kiro Journal\n\n## 2026-12-02T14:03:11.000Z — kiro-cli\n\n' +
        '- **Session:** a1b2c3d4\n' +
        '- **Spec / task completed:** unknown\n' +
        '- **Files changed since last commit:** `base.txt`, `new.txt`\n\n',
    );
  });

  it('writes surface unknown without a Kiro environment marker', async () => {
    await initRepo();
    await writeFile(join(dir, 'new.txt'), 'x');
    await run(stopEvent(), [], {});
    expect(await readJournal()).toContain('— unknown\n');
  });

  it('detects a task checked since HEAD and ignores an unchecked one', async () => {
    await initRepo('- [x] 1. First\n  - [ ] 1.1 Sub task\n- [ ] 2. Second\n');
    const tasksFile = join(dir, '.kiro', 'specs', 'demo', 'tasks.md');
    await writeFile(tasksFile, '- [ ] 1. First\n  - [x] 1.1 Sub task\n- [x] 2. Second\n');
    await run(stopEvent(), [], KIRO_ENV);
    const text = await readJournal();
    expect(text).toContain('**Spec / task completed:** demo / 1.1 Sub task; demo / 2 Second');
    expect(text).not.toContain('demo / 1 First');
    expect(text).toContain('`.kiro/specs/demo/tasks.md`');
  });

  it('reports checked tasks of an untracked new tasks.md', async () => {
    await initRepo();
    await mkdir(join(dir, '.kiro', 'specs', 'fresh'), { recursive: true });
    await writeFile(join(dir, '.kiro', 'specs', 'fresh', 'tasks.md'), '- [x] 1. Done\n- [ ] 2. Open\n');
    await run(stopEvent(), [], KIRO_ENV);
    expect(await readJournal()).toContain('fresh / 1 Done');
  });

  it('excludes the journal file itself, so it does not trigger itself', async () => {
    await initRepo();
    await run(stopEvent(), [], KIRO_ENV);
    await mkdir(join(dir, 'docs'), { recursive: true });
    await writeFile(journalFile(), '# Kiro Journal\n\n');
    await run(stopEvent(), [], KIRO_ENV);
    expect(await readJournal()).toBe('# Kiro Journal\n\n');
    await writeFile(join(dir, 'other.txt'), 'x');
    await run(stopEvent(), [], KIRO_ENV);
    const text = await readJournal();
    expect(text).toContain('`other.txt`');
    expect(text).not.toContain('kiro-journal.md');
  });

  it('caps the number of files and the length of a name', async () => {
    await initRepo();
    for (let i = 0; i < MAX_FILES + 5; i++) await writeFile(join(dir, `f${String(i).padStart(2, '0')}.txt`), 'x');
    await writeFile(join(dir, `${'n'.repeat(200)}.txt`), 'x');
    await run(stopEvent(), [], KIRO_ENV);
    const line = (await readJournal()).split('\n').find((l) => l.includes('Files changed')) as string;
    expect(line).toContain('(+6 more)');
    expect(line.match(/`/g)?.length).toBe(MAX_FILES * 2);
    expect(line).not.toContain('n'.repeat(MAX_NAME + 1));
  });

  it('strips control characters from file names', async () => {
    await initRepo();
    await writeFile(join(dir, 'a\u001b[31mred\u0007\u0085.txt'), 'x');
    await run(stopEvent(), [], KIRO_ENV);
    const text = await readJournal();
    expect(text).toContain('`a[31mred.txt`');
    // eslint-disable-next-line no-control-regex
    expect(text.replace(/\n/g, '')).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
  });

  it('reports the new name of a renamed file', async () => {
    await initRepo();
    git('mv', 'base.txt', 'moved.txt');
    await run(stopEvent(), [], KIRO_ENV);
    const text = await readJournal();
    expect(text).toContain('`moved.txt`');
    expect(text).not.toContain('`base.txt`');
  });

  it('is append-only: earlier bytes stay unchanged', async () => {
    await initRepo();
    await writeFile(join(dir, 'a.txt'), 'x');
    await run(stopEvent(), [], KIRO_ENV);
    await appendFile(journalFile(), 'hand-written line\n');
    const mid = await readJournal();
    await run(stopEvent(), [], KIRO_ENV);
    const after = await readJournal();
    expect(after.startsWith(mid)).toBe(true);
    expect(after.length).toBeGreaterThan(mid.length);
    expect(after.match(/# Kiro Journal/g)).toHaveLength(1);
  });

  it('never writes an environment value or the raw event', async () => {
    await initRepo();
    await writeFile(join(dir, 'a.txt'), 'x');
    const secret = 'sk-live-0123456789abcdef';
    await run(stopEvent({ note: secret, prompt: 'SECRET PROMPT TEXT', extra: { deep: 1 } }), [], {
      ...KIRO_ENV,
      KIRO_CHAT_LOG_FILE: '/home/someone/.kiro/chat-0123456789.log',
      SOME_VAR: secret,
    });
    const text = await readJournal();
    for (const bad of [secret, 'SECRET PROMPT TEXT', 'hook_event_name', 'present', '/home/someone', dir]) {
      expect(text).not.toContain(bad);
    }
  });

  it('uses the recorded fixture event: session id that is not plain falls back to unknown', async () => {
    await initRepo();
    await writeFile(join(dir, 'a.txt'), 'x');
    const fixture = JSON.parse(await readFile(FIXTURE_EVENT, 'utf8')) as { kiroVersion: string; event: unknown };
    expect(fixture.kiroVersion).toBe('kiro-cli 3.8.1');
    expect(Object.keys(fixture.event as object).sort()).toEqual(['cwd', 'hook_event_name', 'session_id']);
    // The fixture's cwd is redacted and does not exist: git is skipped and nothing is written.
    const skipped = await run(JSON.stringify(fixture.event), [], KIRO_ENV);
    expect(skipped.code).toBe(0);
    expect(existsSync(journalFile())).toBe(false);
    const r = await run(JSON.stringify({ ...(fixture.event as object), cwd: dir }), [], KIRO_ENV);
    expect(r.code).toBe(0);
    const text = await readJournal();
    expect(text).toContain('- **Session:** unknown');
    expect(text).toContain('`a.txt`');
  });

  it('falls back when fields are missing or malformed', async () => {
    await initRepo();
    await writeFile(join(dir, 'a.txt'), 'x');
    await run('{}', [], KIRO_ENV);
    await run('[1,2]', [], KIRO_ENV);
    await run(JSON.stringify({ session_id: 42, cwd: 7 }), [], KIRO_ENV);
    const text = await readJournal();
    expect(text.match(/- \*\*Session:\*\* unknown/g)).toHaveLength(3);
  });

  it('exits 0 on malformed stdin and still uses the git facts', async () => {
    await initRepo();
    await writeFile(join(dir, 'a.txt'), 'x');
    const r = await run('{not json', [], KIRO_ENV);
    expect(r.code).toBe(0);
    expect(await readJournal()).toContain('`a.txt`');
  });

  it('exits 0 through the real process and writes in the temp repo only', async () => {
    await initRepo();
    await writeFile(join(dir, 'a.txt'), 'x');
    const r = spawnSync(process.execPath, [GATE, 'journal-entry'], {
      input: stopEvent(),
      cwd: dir,
      encoding: 'utf-8',
      timeout: 30000,
      env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() },
    });
    expect(r.status).toBe(0);
    expect(await readJournal()).toContain('`a.txt`');
  });
});

describe('journal-entry trust boundary for the event cwd', () => {
  let outside: string;
  beforeEach(async () => {
    await initRepo();
    await writeFile(join(dir, 'inside.txt'), 'x');
    outside = await mkdtemp(join(tmpdir(), 'necropolis-outside-'));
  });
  afterEach(async () => {
    await rm(outside, { recursive: true, force: true });
  });

  function ctxFor(stdin: string, git?: GitRunner): { ctx: Ctx; err: string[] } {
    const err: string[] = [];
    return {
      err,
      ctx: {
        args: [],
        json: false,
        deps: async () => {
          throw new Error('unused');
        },
        readStdin: async () => stdin,
        out: () => undefined,
        err: (t) => void err.push(t),
        env: KIRO_ENV,
        clock,
        cwd: dir,
      },
    };
  }

  /** A runner that records every call and delegates to nothing. */
  function spy(): { calls: { args: string[]; cwd: string }[]; git: GitRunner } {
    const calls: { args: string[]; cwd: string }[] = [];
    return {
      calls,
      git: async (args, cwd) => {
        calls.push({ args, cwd });
        return args[0] === 'rev-parse' ? `${cwd}\n` : ' M leaked.txt\0';
      },
    };
  }

  async function expectSkipped(eventCwd: unknown): Promise<void> {
    const s = spy();
    const { ctx } = ctxFor(stopEvent({ cwd: eventCwd }));
    expect(await journalEntry(ctx, journalFile(), s.git)).toBe(0);
    expect(s.calls).toEqual([]);
    expect(existsSync(journalFile())).toBe(false);
  }

  it('skips git for a sibling temporary repository', async () => {
    await expectSkipped(outside);
  });

  it('skips git for the filesystem root', async () => {
    await expectSkipped('/');
  });

  it('skips git for a ".." path that escapes the workspace', async () => {
    await expectSkipped(join(dir, '..', basename(outside)));
    await expectSkipped(join(dir, 'x', '..', '..'));
    await expectSkipped(`${dir}/../${basename(outside)}`);
  });

  it('skips git for a symlink inside the workspace that points outside', async () => {
    await symlink(outside, join(dir, 'link'));
    await expectSkipped(join(dir, 'link'));
  });

  it('skips git for a nonexistent path or one with a NUL byte', async () => {
    await expectSkipped(join(dir, 'does-not-exist'));
    await expectSkipped(`${dir}\0/..`);
  });

  it('runs git for a subdirectory, and for a symlink that stays inside', async () => {
    await mkdir(join(dir, 'sub'), { recursive: true });
    await symlink(join(dir, 'sub'), join(dir, 'inner'));
    for (const c of [join(dir, 'sub'), join(dir, 'inner'), join(dir, 'sub', '..', 'sub'), 'sub']) {
      const s = spy();
      const { ctx } = ctxFor(stopEvent({ cwd: c }));
      await journalEntry(ctx, journalFile(), s.git);
      expect(s.calls.length).toBeGreaterThan(0);
      expect(s.calls[0]!.cwd.startsWith(dir)).toBe(true);
    }
  });

  it('uses the trusted root for a missing or non-string event cwd', async () => {
    for (const stdin of [JSON.stringify({ session_id: 'abc' }), stopEvent({ cwd: 5 }), stopEvent({ cwd: null }), '{bad']) {
      const s = spy();
      const { ctx } = ctxFor(stdin);
      await journalEntry(ctx, journalFile(), s.git);
      expect(s.calls[0]!.cwd).toBe(dir);
    }
  });

  it('with the real runner, an outside cwd starts no git process and writes no git text', async () => {
    const bin = join(dir, '..', `${basename(dir)}-fakebin`);
    await mkdir(bin);
    const marker = join(bin, 'git-was-run');
    await writeFile(join(bin, 'git'), `#!/bin/sh\necho run >> "${marker}"\nexit 1\n`);
    await chmod(join(bin, 'git'), 0o755);
    const saved = process.env.PATH;
    process.env.PATH = `${bin}:${saved}`;
    try {
      const { ctx } = ctxFor(stopEvent({ cwd: outside }));
      expect(await journalEntry(ctx, journalFile())).toBe(0);
      expect(existsSync(marker)).toBe(false);
      expect(existsSync(journalFile())).toBe(false);
      // Control: the same fake git is used when the cwd is trusted.
      const trusted = ctxFor(stopEvent());
      await journalEntry(trusted.ctx, journalFile());
      expect(existsSync(marker)).toBe(true);
    } finally {
      process.env.PATH = saved;
      await rm(bin, { recursive: true, force: true });
    }
  });

  it('does not run a repository-configured core.fsmonitor command in the trusted workspace', async () => {
    const marker = join(outside, 'fsmonitor-ran');
    const script = join(outside, 'fsmon.sh');
    await writeFile(script, `#!/bin/sh\necho run >> "${marker}"\nprintf '\\0'\n`);
    await chmod(script, 0o755);
    git('config', 'core.fsmonitor', script);
    // Control: a plain, unhardened git status does run the configured command.
    execFileSync('git', ['status', '--porcelain'], { cwd: dir, env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } });
    const controlRan = existsSync(marker);
    await rm(marker, { force: true });
    const { ctx } = ctxFor(stopEvent());
    expect(await journalEntry(ctx, journalFile())).toBe(0);
    expect(existsSync(marker)).toBe(false);
    expect(await readJournal()).toContain('`inside.txt`');
    expect(controlRan).toBe(true);
  });

  it('exits 0 and appends nothing when git hangs past the timeout', async () => {
    const bin = join(outside, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'git'), '#!/bin/sh\nexec sleep 30\n');
    await chmod(join(bin, 'git'), 0o755);
    const saved = process.env.PATH;
    process.env.PATH = `${bin}:${saved}`;
    try {
      const { ctx } = ctxFor(stopEvent());
      const t0 = Date.now();
      expect(await journalEntry(ctx, journalFile())).toBe(0);
      expect(Date.now() - t0).toBeLessThan(6000);
      expect(existsSync(journalFile())).toBe(false);
    } finally {
      process.env.PATH = saved;
    }
  }, 15000);
});

describe('journal-entry without usable git', () => {
  it('appends nothing and exits 0 outside a repository', async () => {
    const r = await run(stopEvent());
    expect(r.code).toBe(0);
    expect(existsSync(journalFile())).toBe(false);
  });

  it('appends nothing and exits 0 when git fails, using an injected runner', async () => {
    const ctx: Ctx = {
      args: [],
      json: false,
      deps: async () => {
        throw new Error('unused');
      },
      readStdin: async () => stopEvent(),
      out: () => undefined,
      err: () => undefined,
      env: KIRO_ENV,
      clock,
      cwd: dir,
    };
    const code = await journalEntry(ctx, journalFile(), async () => {
      throw new Error('git: command not found');
    });
    expect(code).toBe(0);
    expect(existsSync(journalFile())).toBe(false);
  });

  it('uses an injected runner for the facts', async () => {
    const ctx: Ctx = {
      args: [],
      json: false,
      deps: async () => {
        throw new Error('unused');
      },
      readStdin: async () => stopEvent(),
      out: () => undefined,
      err: () => undefined,
      env: KIRO_ENV,
      clock,
      cwd: dir,
    };
    const seen: string[][] = [];
    const code = await journalEntry(ctx, journalFile(), async (args) => {
      seen.push(args);
      return args[0] === 'rev-parse' ? `${dir}\n` : 'M  stub.txt\0';
    });
    expect(code).toBe(0);
    expect(seen.map((a) => a[0])).toEqual(['rev-parse', 'status']);
    expect(await readJournal()).toContain('`stub.txt`');
  });

  it('exits 0 when the journal cannot be written', async () => {
    await initRepo();
    await writeFile(join(dir, 'a.txt'), 'x');
    await writeFile(join(dir, 'docs'), 'a file where the directory should be');
    const r = await run(stopEvent(), [], KIRO_ENV);
    expect(r.code).toBe(0);
    expect(r.err).toContain('no entry appended');
  });
});

describe('pure helpers', () => {
  it('parses porcelain -z records including renames and names with spaces', () => {
    expect(parsePorcelainZ(' M a b.txt\0R  new.txt\0old.txt\0?? c.txt\0')).toEqual(['a b.txt', 'new.txt', 'c.txt']);
    expect(parsePorcelainZ('')).toEqual([]);
  });

  it('completedTasks compares checkboxes and treats a missing HEAD as all unchecked', () => {
    expect(completedTasks('- [ ] 1. A\n- [x] 2. B\n', '- [x] 1. A\n- [ ] 2. B\n')).toEqual([{ id: '1', title: 'A' }]);
    expect(completedTasks(null, '- [x] 1.2 Sub\n')).toEqual([{ id: '1.2', title: 'Sub' }]);
  });

  it('formatEntry returns null for an idle turn', () => {
    expect(formatEntry(clock, { files: [], tasks: [] }, 'abc', KIRO_ENV)).toBeNull();
  });

  it('formatEntry never emits a control character or more than the caps for arbitrary names', () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { minLength: 1, maxLength: 40 }), (files) => {
        const entry = formatEntry(clock, { files, tasks: [] }, 'abc', {}) as string;
        // eslint-disable-next-line no-control-regex
        expect(entry.replace(/\n/g, '')).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
        const line = entry.split('\n').find((l) => l.includes('Files changed')) as string;
        expect(line.match(/`/g)?.length ?? 0).toBeLessThanOrEqual(MAX_FILES * 2);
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
