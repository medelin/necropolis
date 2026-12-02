// SPDX-License-Identifier: AGPL-3.0-only
// journal-entry tests. Every file lives in a temporary directory; the repository
// journal is never touched.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from './cli.js';
import { sanitiseEvent } from './journal.js';

const GATE = fileURLToPath(new URL('../bin/gate.js', import.meta.url));
const NOW = Date.UTC(2026, 11, 2, 14, 3, 11);
const clock = { now: () => NOW };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'necropolis-journal-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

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

const journalFile = (): string => join(dir, 'docs', 'kiro-journal.md');

describe('journal-entry', () => {
  it('creates the journal with a title line and one entry when missing', async () => {
    const r = await run('{}');
    expect(r.code).toBe(0);
    const text = await readFile(journalFile(), 'utf8');
    expect(text.startsWith('# Kiro Journal\n\n## 2026-12-02T14:03:11.000Z — unknown\n')).toBe(true);
  });

  it('appends and leaves earlier bytes unchanged', async () => {
    await run('{}');
    const before = await readFile(journalFile(), 'utf8');
    await appendFile(journalFile(), 'hand-written line\n');
    const mid = await readFile(journalFile(), 'utf8');
    await run('{}');
    const after = await readFile(journalFile(), 'utf8');
    expect(after.startsWith(mid)).toBe(true);
    expect(mid.startsWith(before)).toBe(true);
    expect(after.length).toBeGreaterThan(mid.length);
  });

  it('keeps an existing file without adding a second title', async () => {
    await run('{}');
    await run('{}');
    const text = await readFile(journalFile(), 'utf8');
    expect(text.match(/# Kiro Journal/g)).toHaveLength(1);
    expect(text.match(/^## /gm)).toHaveLength(2);
  });

  it('writes unknown for every field whatever the event holds', async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue(), async (event) => {
        await rm(join(dir, 'docs'), { recursive: true, force: true });
        await run(JSON.stringify(event));
        const text = await readFile(journalFile(), 'utf8');
        expect(text).toBe(
          '# Kiro Journal\n\n## 2026-12-02T14:03:11.000Z — unknown\n\n' +
            '- **Spec / task:** unknown\n- **Prompt:** unknown\n- **Did:** unknown\n- **Follow-up:** unknown\n\n',
        );
      }),
      { numRuns: 20 },
    );
  });

  it('never writes an environment value', async () => {
    const secret = 'sk-live-0123456789abcdef';
    await run(JSON.stringify({ note: secret }), [], { SOME_VAR: secret });
    expect(await readFile(journalFile(), 'utf8')).not.toContain(secret);
  });

  it('appends an entry and exits 0 on malformed stdin', async () => {
    const r = await run('{not json');
    expect(r.code).toBe(0);
    expect(await readFile(journalFile(), 'utf8')).toContain('— unknown');
  });

  it('exits 0 when the journal cannot be written', async () => {
    await writeFile(join(dir, 'docs'), 'a file where the directory should be');
    const r = await run('{}');
    expect(r.code).toBe(0);
    expect(r.err).toContain('could not append');
  });

  it('exits 0 with no journal directory change when run through the real process in a temp cwd', async () => {
    const r = spawnSync(process.execPath, [GATE, 'journal-entry'], {
      input: 'garbage',
      cwd: dir,
      encoding: 'utf-8',
      timeout: 30000,
    });
    expect(r.status).toBe(0);
    expect(await readFile(journalFile(), 'utf8')).toContain('# Kiro Journal');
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

  it('ignores the flag without a path, with a stderr Note, and still exits 0 and journals', async () => {
    const r = await run('{}', ['--record-event']);
    expect(r.code).toBe(0);
    expect(r.err).toContain('--record-event needs a path');
    expect(existsSync(journalFile())).toBe(true);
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
