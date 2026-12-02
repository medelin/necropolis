// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { makeConfig } from '../vite.config';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const temps: string[] = [];

afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('Audio_Flag in the Vite config', () => {
  // **Validates: Requirements 19.1, 19.17, 19.18, 19.19**
  it('is true when the base directory holds public/audio/theme.mp3', () => {
    const dir = mkdtempSync(join(tmpdir(), 'necropolis-flag-'));
    temps.push(dir);
    mkdirSync(join(dir, 'public/audio'), { recursive: true });
    writeFileSync(join(dir, 'public/audio/theme.mp3'), 'stub');
    expect(makeConfig(dir).define).toEqual({ __NECROPOLIS_AUDIO__: 'true' });
  });

  it('is false when the file is absent', () => {
    const dir = mkdtempSync(join(tmpdir(), 'necropolis-flag-'));
    temps.push(dir);
    expect(makeConfig(dir).define).toEqual({ __NECROPOLIS_AUDIO__: 'false' });
  });

  it('the Pages build without the file has the flag false and no dist/audio', async () => {
    // The repository never holds the file (git-ignored, owner supplied); the real config reads it from the package root.
    expect(existsSync(join(webRoot, 'public/audio/theme.mp3'))).toBe(false);
    const outDir = mkdtempSync(join(tmpdir(), 'necropolis-pages-'));
    temps.push(outDir);
    await build({
      root: webRoot,
      configFile: join(webRoot, 'vite.config.ts'),
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true, reportCompressedSize: false },
    });
    expect(existsSync(join(outDir, 'audio'))).toBe(false);
    const js = walk(outDir).filter((f) => f.endsWith('.js'));
    expect(js.length).toBeGreaterThan(0);
    const text = js.map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(text).not.toContain('__NECROPOLIS_AUDIO__');
  }, 120_000);
});
