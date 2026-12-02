// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  base: './',
  server: {
    fs: { allow: [repoRoot] },
  },
});
