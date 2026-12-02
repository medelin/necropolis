// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHeadLine, readHead } from './head-reader.js';

const SHA1 = 'a'.repeat(40);
const SHA256 = 'b'.repeat(64);
const UNKNOWN = { kind: 'unknown' };

let dir: string;
let outside: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'necropolis-head-'));
  outside = await mkdtemp(join(tmpdir(), 'necropolis-head-out-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

async function head(content: string | Buffer): Promise<ReturnType<typeof readHead>> {
  await mkdir(join(dir, '.git'), { recursive: true });
  await writeFile(join(dir, '.git', 'HEAD'), content);
  return readHead(dir);
}

describe('readHead', () => {
  it('reads a branch, with slashes, dots and dashes', async () => {
    expect(await head('ref: refs/heads/main\n')).toEqual({ kind: 'branch', value: 'main' });
    expect(await head('ref: refs/heads/feature/a-b_c.1\n')).toEqual({ kind: 'branch', value: 'feature/a-b_c.1' });
    expect(await head('ref: refs/heads/main')).toEqual({ kind: 'branch', value: 'main' });
  });

  it('reads a detached 40 or 64 hex id', async () => {
    expect(await head(`${SHA1}\n`)).toEqual({ kind: 'commit', value: SHA1 });
    expect(await head(`${SHA256}\n`)).toEqual({ kind: 'commit', value: SHA256 });
  });

  it('uses only the first line', async () => {
    expect(await head('ref: refs/heads/main\nref: refs/heads/other\x00\x1b\n')).toEqual({ kind: 'branch', value: 'main' });
  });

  it('gives unknown for hostile or malformed content', async () => {
    const bad = [
      'ref: refs/heads/ma\x1b[31min\n',
      'ref: refs/heads/ma\x00in\n',
      'ref: refs/heads/main\r\n',
      'ref: refs/heads/../../etc\n',
      'ref: refs/heads/a/../b\n',
      'ref: refs/heads//a\n',
      'ref: refs/heads/a/\n',
      'ref: refs/heads/\n',
      'ref: refs/heads/a b\n',
      'ref: refs/heads/$(touch x)\n',
      'ref: refs/heads/`id`\n',
      'ref: refs/heads/ünï\n',
      `ref: refs/heads/${'a'.repeat(101)}\n`,
      'ref: refs/tags/v1\n',
      'ref:refs/heads/main\n',
      `${'a'.repeat(39)}\n`,
      `${'A'.repeat(40)}\n`,
      `${'a'.repeat(41)}\n`,
      `${SHA1} extra\n`,
      '',
      '\n',
    ];
    for (const b of bad) expect(await head(b), JSON.stringify(b)).toEqual(UNKNOWN);
  });

  it('gives unknown for a very long line, with and without a newline', async () => {
    expect(await head(`ref: refs/heads/${'a'.repeat(5000)}\n`)).toEqual(UNKNOWN);
    expect(await head(`ref: refs/heads/${'a'.repeat(300)}`)).toEqual(UNKNOWN);
    expect(await head(Buffer.alloc(1_000_000, 0x61))).toEqual(UNKNOWN);
  });

  it('gives unknown for invalid UTF-8 bytes in the name', async () => {
    expect(await head(Buffer.from([0x72, 0x65, 0x66, 0x3a, 0x20, 0xff, 0xfe, 0x0a]))).toEqual(UNKNOWN);
  });

  it('gives unknown without .git, with an unreadable HEAD, or a directory as HEAD', async () => {
    expect(await readHead(dir)).toEqual(UNKNOWN);
    await mkdir(join(dir, '.git', 'HEAD'), { recursive: true });
    expect(await readHead(dir)).toEqual(UNKNOWN);
    expect(await readHead(join(dir, 'missing'))).toEqual(UNKNOWN);
  });

  it('never follows a symlinked HEAD', async () => {
    await writeFile(join(outside, 'HEAD'), 'ref: refs/heads/leaked\n');
    await mkdir(join(dir, '.git'));
    await symlink(join(outside, 'HEAD'), join(dir, '.git', 'HEAD'));
    expect(await readHead(dir)).toEqual(UNKNOWN);
  });

  it('never follows a symlinked .git', async () => {
    await mkdir(join(outside, 'g'));
    await writeFile(join(outside, 'g', 'HEAD'), 'ref: refs/heads/leaked\n');
    await symlink(join(outside, 'g'), join(dir, '.git'));
    expect(await readHead(dir)).toEqual(UNKNOWN);
    // also a symlink inside the workspace is refused: it is simple and safe to refuse every one
    await rm(join(dir, '.git'));
    await mkdir(join(dir, 'real'));
    await writeFile(join(dir, 'real', 'HEAD'), 'ref: refs/heads/x\n');
    await symlink(join(dir, 'real'), join(dir, '.git'));
    expect(await readHead(dir)).toEqual(UNKNOWN);
  });
});

describe('readHead with a gitdir file', () => {
  async function gitdirFile(line: string): Promise<void> {
    await writeFile(join(dir, '.git'), line);
  }

  it('follows a relative path that stays inside the root', async () => {
    await mkdir(join(dir, 'meta', 'wt'), { recursive: true });
    await writeFile(join(dir, 'meta', 'wt', 'HEAD'), 'ref: refs/heads/wt\n');
    await gitdirFile('gitdir: meta/wt\n');
    expect(await readHead(dir)).toEqual({ kind: 'branch', value: 'wt' });
  });

  it('refuses traversal, absolute paths and odd paths', async () => {
    await mkdir(join(outside, 'x'), { recursive: true });
    await writeFile(join(outside, 'x', 'HEAD'), 'ref: refs/heads/leaked\n');
    await mkdir(join(dir, 'meta'), { recursive: true });
    await writeFile(join(dir, 'meta', 'HEAD'), 'ref: refs/heads/inside\n');
    const bad = [
      `gitdir: ${join(outside, 'x')}\n`,
      `gitdir: ${join(dir, 'meta')}\n`, // absolute, even though inside
      'gitdir: ../x\n',
      'gitdir: meta/../meta\n',
      'gitdir: ..\n',
      'gitdir: /\n',
      'gitdir: .\n',
      'gitdir: meta\\..\\meta\n',
      'gitdir: \n',
      'gitdir: me\x00ta\n',
      'gitdir: me\x1bta\n',
      `gitdir: ${'a/'.repeat(200)}\n`,
      `gitdir: ${'a'.repeat(5000)}\n`,
      'gitdir: nonexistent\n',
      'not a gitdir line\n',
    ];
    for (const b of bad) {
      await rm(join(dir, '.git'), { force: true });
      await gitdirFile(b);
      expect(await readHead(dir), JSON.stringify(b)).toEqual(UNKNOWN);
    }
  });

  it('refuses a gitdir path that is a symlink out of the root', async () => {
    await mkdir(join(outside, 'x'), { recursive: true });
    await writeFile(join(outside, 'x', 'HEAD'), 'ref: refs/heads/leaked\n');
    await symlink(join(outside, 'x'), join(dir, 'linked'));
    await gitdirFile('gitdir: linked\n');
    expect(await readHead(dir)).toEqual(UNKNOWN);
  });

  it('does not chain: a gitdir target whose HEAD is a symlink gives unknown', async () => {
    await mkdir(join(dir, 'meta'));
    await writeFile(join(outside, 'HEAD'), 'ref: refs/heads/leaked\n');
    await symlink(join(outside, 'HEAD'), join(dir, 'meta', 'HEAD'));
    await gitdirFile('gitdir: meta\n');
    expect(await readHead(dir)).toEqual(UNKNOWN);
  });
});

describe('parseHeadLine properties', () => {
  it('only ever returns a value that matches the strict patterns', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (line) => {
        const r = parseHeadLine(line) as { kind: string; value?: string };
        if (r.kind === 'branch') {
          expect(r.value).toMatch(/^[A-Za-z0-9._/-]{1,100}$/);
          expect((r.value as string).split('/')).not.toContain('..');
        } else if (r.kind === 'commit') {
          expect(r.value).toMatch(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('never accepts a control character anywhere in a branch line', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), fc.constantFrom('\x00', '\x07', '\x1b', '\x7f', '\x85'), (s, c) => {
        expect(parseHeadLine(`ref: refs/heads/a${s}${c}b`).kind).not.toBe('branch');
      }),
      { numRuns: 100 },
    );
  });
});
