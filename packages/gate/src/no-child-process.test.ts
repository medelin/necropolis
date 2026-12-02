// SPDX-License-Identifier: AGPL-3.0-only
// Req 9.11.1: no non-test source of the gate or the MCP server may use `child_process`.
// This covers the deps-gate path (`hook-check`) and the report-on-stop path (`journal-entry`).

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCAN_DIRS = ['packages/gate/src', 'packages/gate/bin', 'packages/mcp/src', 'packages/mcp/bin'];
const SOURCE = /\.(?:ts|tsx|js|mjs|cjs)$/;
const TEST = /\.test\.(?:ts|tsx|js|mjs|cjs)$/;
const FORBIDDEN = /child_process|spawn_sync|process\.binding/;

async function files(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await files(path)));
    else if (SOURCE.test(e.name) && !TEST.test(e.name)) out.push(path);
  }
  return out;
}

describe('no child process in the gate and the MCP server', () => {
  it('scans a non-empty set of source files, including hook-check and journal', async () => {
    const all = (await Promise.all(SCAN_DIRS.map((d) => files(join(ROOT, d))))).flat();
    const names = all.map((p) => p.slice(ROOT.length));
    expect(names).toContain('packages/gate/src/hook-check.ts');
    expect(names).toContain('packages/gate/src/journal.ts');
    expect(names).toContain('packages/gate/bin/gate.js');
    expect(names.some((n) => n.startsWith('packages/mcp/src/'))).toBe(true);
  });

  it('no non-test file refers to child_process', async () => {
    const offenders: string[] = [];
    for (const d of SCAN_DIRS) {
      for (const f of await files(join(ROOT, d))) {
        if (FORBIDDEN.test(await readFile(f, 'utf8'))) offenders.push(f.slice(ROOT.length));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the git helper and its test are gone', () => {
    expect(existsSync(join(ROOT, 'packages/gate/src/git.ts'))).toBe(false);
    expect(existsSync(join(ROOT, 'packages/gate/src/git.test.ts'))).toBe(false);
  });
});
