// SPDX-License-Identifier: AGPL-3.0-only
// Reads the branch or commit from `.git/HEAD` as plain text (Req 9.11.3). It runs nothing and
// reads nothing but one small file in the trusted workspace root. `.git` or `HEAD` that is a
// symlink, content that does not match a strict pattern, and any `gitdir:` that is absolute,
// contains `..`, or leaves the root all give "unknown".

import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const HEAD_READ_BYTES = 256;
export const MAX_BRANCH = 100;

export type HeadInfo = { kind: 'branch' | 'commit'; value: string } | { kind: 'unknown' };

const UNKNOWN: HeadInfo = { kind: 'unknown' };
const BRANCH = /^[A-Za-z0-9._/-]{1,100}$/;
const HEX_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// eslint-disable-next-line no-control-regex
const HAS_CONTROL = /[\x00-\x1f\x7f-\x9f]/;
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

/** The first line of at most `HEAD_READ_BYTES` bytes of a regular, non-symlink file, or null. */
async function firstLine(path: string): Promise<string | null> {
  let st;
  try {
    st = await lstat(path);
  } catch {
    return null;
  }
  if (!st.isFile()) return null; // symlinks, directories, devices, fifos
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | NO_FOLLOW | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  try {
    const buf = Buffer.alloc(HEAD_READ_BYTES);
    const { bytesRead } = await handle.read(buf, 0, HEAD_READ_BYTES, 0);
    const text = buf.subarray(0, bytesRead).toString('utf8');
    const nl = text.indexOf('\n');
    if (nl === -1 && bytesRead === HEAD_READ_BYTES) return null; // over-long line
    const line = nl === -1 ? text : text.slice(0, nl);
    return HAS_CONTROL.test(line) ? null : line;
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Validates `refs/heads/<name>` content. Exported for tests. */
export function parseHeadLine(line: string): HeadInfo {
  if (HEX_ID.test(line)) return { kind: 'commit', value: line };
  const m = /^ref: refs\/heads\/(.+)$/.exec(line);
  if (!m) return UNKNOWN;
  const name = m[1] as string;
  if (name.length > MAX_BRANCH || !BRANCH.test(name)) return UNKNOWN;
  if (name.startsWith('/') || name.endsWith('/') || name.includes('//')) return UNKNOWN;
  if (name.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) return UNKNOWN;
  return { kind: 'branch', value: name };
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** The `.git` directory to read HEAD from, or null. Follows a `gitdir:` file only when simple and safe. */
async function gitDirectory(root: string): Promise<string | null> {
  const dotGit = join(root, '.git');
  let st;
  try {
    st = await lstat(dotGit);
  } catch {
    return null;
  }
  if (st.isSymbolicLink()) return null;
  if (st.isDirectory()) return dotGit;
  if (!st.isFile()) return null;
  const line = await firstLine(dotGit);
  const m = line === null ? null : /^gitdir: (.+)$/.exec(line);
  if (!m) return null;
  const rel = m[1] as string;
  if (isAbsolute(rel) || rel.includes('\\') || rel.split('/').some((s) => s === '..')) return null;
  const candidate = resolve(root, rel);
  if (!inside(root, candidate)) return null;
  try {
    const real = await realpath(candidate);
    if (real === root || !inside(root, real)) return null;
    const target = await lstat(real);
    return target.isDirectory() ? real : null;
  } catch {
    return null;
  }
}

/** Branch or commit of the repository at the trusted workspace root; `unknown` for anything else. */
export async function readHead(trustedRoot: string): Promise<HeadInfo> {
  try {
    const root = await realpath(trustedRoot);
    const dir = await gitDirectory(root);
    if (dir === null) return UNKNOWN;
    const line = await firstLine(join(dir, 'HEAD'));
    return line === null ? UNKNOWN : parseHeadLine(line);
  } catch {
    return UNKNOWN;
  }
}
