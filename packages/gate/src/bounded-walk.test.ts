// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boundedWalk, WALK_LIMITS } from './bounded-walk.js';

const NOW = Date.UTC(2026, 11, 2, 14, 0, 0);
const SINCE = NOW - 3_600_000;

let root: string;
let outside: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'necropolis-walk-')));
  outside = await realpath(await mkdtemp(join(tmpdir(), 'necropolis-walk-out-')));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

async function put(base: string, rel: string, ageMs = 1000): Promise<void> {
  const p = join(base, rel);
  await mkdir(join(p, '..'), { recursive: true });
  await writeFile(p, 'x');
  const t = new Date(NOW - ageMs);
  await utimes(p, t, t);
}

const walk = (over: Partial<Parameters<typeof boundedWalk>[0]> = {}): ReturnType<typeof boundedWalk> =>
  boundedWalk({ root, sinceMs: SINCE, maxNames: 20, ...over });

describe('boundedWalk', () => {
  it('lists only files newer than the start, sorted, with POSIX relative names', async () => {
    await put(root, 'b.txt');
    await put(root, 'a/z.txt');
    await put(root, 'old.txt', 2 * 3_600_000);
    const r = await walk();
    expect(r.names).toEqual(['a/z.txt', 'b.txt']);
    expect(r.total).toBe(2);
    expect(r.incomplete).toBe(false);
  });

  it('keeps at most maxNames names but counts all', async () => {
    for (let i = 0; i < 30; i++) await put(root, `f${String(i).padStart(2, '0')}`);
    const r = await walk({ maxNames: 5 });
    expect(r.names).toEqual(['f00', 'f01', 'f02', 'f03', 'f04']);
    expect(r.total).toBe(30);
  });

  it('skips .git, node_modules, dist, coverage, .cache and the excluded file', async () => {
    for (const d of ['.git', 'node_modules', 'dist', 'coverage', '.cache']) await put(root, `${d}/f`);
    await put(root, 'sub/node_modules/f');
    await put(root, 'docs/kiro-journal.md');
    await put(root, 'keep');
    const r = await walk({ excludeRel: 'docs/kiro-journal.md' });
    expect(r.names).toEqual(['keep']);
  });

  it('stops at the depth limit and reports incomplete', async () => {
    await put(root, 'd1/d2/d3/ok.txt');
    await put(root, 'd1/d2/d3/d4/d5/too-deep.txt');
    const r = await walk({ maxDepth: 3 });
    expect(r.names).toEqual(['d1/d2/d3/ok.txt']);
    expect(r.incomplete).toBe(true);
  });

  it('uses the default depth limit of 8', async () => {
    expect(WALK_LIMITS.maxDepth).toBe(8);
    await put(root, `${'d/'.repeat(8)}in.txt`);
    await put(root, `${'e/'.repeat(9)}out.txt`);
    const r = await walk();
    expect(r.names).toEqual([`${'d/'.repeat(8)}in.txt`]);
    expect(r.incomplete).toBe(true);
  });

  it('stops at the directory-count limit', async () => {
    for (let i = 0; i < 20; i++) await put(root, `d${String(i).padStart(2, '0')}/f`);
    const r = await walk({ maxDirs: 5 });
    expect(r.dirsVisited).toBe(5);
    expect(r.incomplete).toBe(true);
    expect(r.total).toBeLessThanOrEqual(4);
  });

  it('stops at the file-count limit', async () => {
    for (let i = 0; i < 30; i++) await put(root, `f${i}`);
    const r = await walk({ maxFiles: 10 });
    expect(r.filesVisited).toBe(10);
    expect(r.incomplete).toBe(true);
    expect(r.total).toBeLessThanOrEqual(10);
  });

  it('stops at the time budget', async () => {
    for (let i = 0; i < 10; i++) await put(root, `f${i}`);
    let t = 0;
    const r = await walk({ budgetMs: 5, now: () => (t += 3) });
    expect(r.incomplete).toBe(true);
  });

  it('does not enter a symlink loop', async () => {
    await put(root, 'real/f.txt');
    await symlink(root, join(root, 'real', 'loop'));
    await symlink('.', join(root, 'self'));
    const r = await walk();
    expect(r.names).toEqual(['real/f.txt']);
    expect(r.incomplete).toBe(false);
    expect(r.dirsVisited).toBe(2); // root and real
  });

  it('does not list a symlink that points outside, to a directory or a file', async () => {
    await put(outside, 'secret/leak.txt');
    await put(outside, 'file.txt');
    await symlink(join(outside, 'secret'), join(root, 'linked-dir'));
    await symlink(join(outside, 'file.txt'), join(root, 'linked-file'));
    await symlink(join(outside, 'missing'), join(root, 'dangling'));
    await put(root, 'own.txt');
    const r = await walk();
    expect(r.names).toEqual(['own.txt']);
  });

  it('collects tracked names separately and in sorted order', async () => {
    await put(root, '.kiro/specs/b/tasks.md');
    await put(root, '.kiro/specs/a/tasks.md');
    await put(root, '.kiro/specs/a/design.md');
    await put(root, '.kiro/specs/c/tasks.md');
    const r = await walk({ tracked: { pattern: /^\.kiro\/specs\/[^/]+\/tasks\.md$/, max: 2 }, maxNames: 1 });
    expect(r.tracked).toEqual(['.kiro/specs/a/tasks.md', '.kiro/specs/b/tasks.md']);
    expect(r.names).toHaveLength(1);
  });

  it('returns an empty result for an unreadable or missing root', async () => {
    const r = await boundedWalk({ root: join(root, 'missing'), sinceMs: 0, maxNames: 5 });
    expect(r.total).toBe(0);
  });
});
