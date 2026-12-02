// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname);

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

// Built by concatenation so this file does not contain the banned tokens itself.
const BANNED: string[] = [
  'inner' + 'HTML',
  'outer' + 'HTML',
  'insertAdjacent' + 'HTML',
  'document.' + 'write',
  'new DOM' + 'Parser',
  'DOM' + 'Parser',
];

describe('Property 8 (static): no HTML-string sinks in packages/web/src', () => {
  // **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6**
  const files = listSourceFiles(SRC);

  it('finds source files', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('covers sound.ts, which does not import motion.ts', () => {
    const sound = files.find((f) => f.endsWith('/sound.ts'));
    expect(sound).toBeDefined();
    const source = readFileSync(sound!, 'utf8');
    expect(source).not.toMatch(/from\s+['"][^'"]*motion['"]/);
    expect(source).not.toMatch(/import\s*\(\s*['"][^'"]*motion['"]/);
  });

  it.each(files.map((f) => [f.slice(SRC.length + 1), f] as const))('%s has no banned tokens', (_n, file) => {
    const source = readFileSync(file, 'utf8');
    for (const token of BANNED) expect(source).not.toContain(token);
  });
});
