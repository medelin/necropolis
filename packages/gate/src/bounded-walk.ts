// SPDX-License-Identifier: AGPL-3.0-only
// A bounded walk of the workspace that lists files modified after a given time (Req 9.11.5).
// It reads names and modification times only, never file content, never follows a symlink
// (a linked directory is not entered and a linked file is not read), and stops at fixed
// limits for depth, directories, files and wall-clock time. It runs nothing.

import { lstat, opendir } from 'node:fs/promises';
import { join } from 'node:path';

export const WALK_LIMITS = {
  maxDepth: 8,
  maxDirs: 2000,
  maxFiles: 20000,
  budgetMs: 5000,
} as const;

export const SKIP_DIRS: ReadonlySet<string> = new Set(['.git', 'node_modules', 'dist', 'coverage', '.cache']);

export interface WalkOptions {
  /** Absolute, real path of the root. */
  root: string;
  /** Only files with a modification time strictly newer than this (epoch ms) are reported. */
  sinceMs: number;
  /** Root-relative POSIX path of a file to leave out (the journal). */
  excludeRel?: string;
  /** How many of the first sorted changed names to keep. */
  maxNames: number;
  /** Extra list of changed names that match `pattern`, first `max` in sorted order. */
  tracked?: { pattern: RegExp; max: number };
  maxDepth?: number;
  maxDirs?: number;
  maxFiles?: number;
  budgetMs?: number;
  /** Monotonic-enough clock for the budget; injectable for tests. */
  now?: () => number;
}

export interface WalkResult {
  /** The first `maxNames` changed names in sorted order. */
  names: string[];
  /** Number of changed files found. */
  total: number;
  tracked: string[];
  /** True when a limit stopped the walk early. */
  incomplete: boolean;
  dirsVisited: number;
  filesVisited: number;
}

function insertSorted(list: string[], name: string, max: number): void {
  let i = list.length;
  while (i > 0 && (list[i - 1] as string) > name) i--;
  if (i >= max) return;
  list.splice(i, 0, name);
  if (list.length > max) list.pop();
}

export async function boundedWalk(opts: WalkOptions): Promise<WalkResult> {
  const maxDepth = opts.maxDepth ?? WALK_LIMITS.maxDepth;
  const maxDirs = opts.maxDirs ?? WALK_LIMITS.maxDirs;
  const maxFiles = opts.maxFiles ?? WALK_LIMITS.maxFiles;
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.budgetMs ?? WALK_LIMITS.budgetMs);
  const result: WalkResult = { names: [], total: 0, tracked: [], incomplete: false, dirsVisited: 0, filesVisited: 0 };
  const stop = (): void => {
    result.incomplete = true;
  };

  async function visit(abs: string, rel: string, depth: number): Promise<void> {
    if (result.dirsVisited >= maxDirs) return stop();
    result.dirsVisited++;
    let dir;
    try {
      dir = await opendir(abs);
    } catch {
      return; // unreadable directory
    }
    const subdirs: string[] = [];
    try {
      for await (const ent of dir) {
        if (result.incomplete) return;
        if (now() > deadline) return stop();
        if (ent.isSymbolicLink()) continue;
        if (ent.isDirectory()) {
          if (!SKIP_DIRS.has(ent.name)) subdirs.push(ent.name);
          continue;
        }
        if (!ent.isFile()) continue;
        if (result.filesVisited >= maxFiles) return stop();
        result.filesVisited++;
        const relName = rel === '' ? ent.name : `${rel}/${ent.name}`;
        if (relName === opts.excludeRel) continue;
        let mtimeMs: number;
        try {
          const st = await lstat(join(abs, ent.name));
          if (!st.isFile()) continue;
          mtimeMs = st.mtimeMs;
        } catch {
          continue;
        }
        if (!(mtimeMs > opts.sinceMs)) continue;
        result.total++;
        insertSorted(result.names, relName, opts.maxNames);
        if (opts.tracked?.pattern.test(relName)) insertSorted(result.tracked, relName, opts.tracked.max);
      }
    } catch {
      return; // the directory vanished or became unreadable mid-walk
    } finally {
      await dir.close().catch(() => undefined);
    }
    subdirs.sort();
    for (const name of subdirs) {
      if (result.incomplete) return;
      if (depth + 1 > maxDepth) {
        stop(); // a directory exists below the depth limit
        return;
      }
      await visit(join(abs, name), rel === '' ? name : `${rel}/${name}`, depth + 1);
    }
  }

  await visit(opts.root, '', 0);
  return result;
}
