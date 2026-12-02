// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

describe('audio is not tracked by git', () => {
  // **Validates: Requirements 19.17, 19.18, 19.19**
  it('git ls-files lists nothing under packages/web/public/audio', () => {
    const out = execFileSync('git', ['ls-files', 'packages/web/public/audio'], { cwd: repoRoot, encoding: 'utf8' });
    expect(out.trim()).toBe('');
  });

  it('.gitignore ignores the audio folder and never ignores .kiro', () => {
    const lines = readFileSync(join(repoRoot, '.gitignore'), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim());
    expect(lines).toContain('packages/web/public/audio/');
    expect(lines.filter((l) => !l.startsWith('#')).some((l) => l.includes('.kiro'))).toBe(false);
  });
});
