// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite';
import type { UserConfig } from 'vite';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const packageRoot = fileURLToPath(new URL('.', import.meta.url));

/**
 * Builds the config for a package directory. The Audio_Flag is true only when the
 * git-ignored theme file exists there at build time (Requirement 19).
 */
export function makeConfig(baseDir: string): UserConfig {
  const audio = existsSync(resolve(baseDir, 'public/audio/theme.mp3'));
  return {
    base: './',
    define: { __NECROPOLIS_AUDIO__: JSON.stringify(audio) },
    server: {
      fs: { allow: [repoRoot] },
    },
  };
}

export default defineConfig(() => makeConfig(packageRoot));
