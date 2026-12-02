// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { parseCommandLine } from './parse-command.js';

// Feature: mcp-gate, Property 2: No Install_Command yields no Install_Request
// **Validates: Requirements 1.16**

/** Segments that do not name `pip install`, `uv add`, `npm install|i`, `pnpm add` or `yarn add`. */
const harmless = fc.constantFrom(
  'echo done',
  'cd app',
  'ls -la',
  'git status',
  'git commit -m "npm install request"',
  'pip freeze',
  'pip list',
  'pip uninstall request',
  'npm test',
  'npm run build',
  'npm uninstall request',
  'npm install',
  'npm i',
  'yarn',
  'yarn install',
  'pnpm install',
  'pnpm run build',
  'uv sync',
  'uv run pytest',
  'cat requirements.txt',
  'grep -r install .',
  'make install',
  'apt install curl',
  'brew install jq',
  'cargo add serde',
  'poetry add requests',
);
const separator = fc.constantFrom(' && ', ' || ', '; ', ' | ', '\n');

const withoutInstall = fc
  .array(harmless, { minLength: 1, maxLength: 6 })
  .chain((segments) =>
    fc
      .array(separator, { minLength: segments.length - 1, maxLength: segments.length - 1 })
      .map((seps) => segments.reduce((acc, s, i) => (i === 0 ? s : acc + seps[i - 1]! + s), '')),
  );

describe('Property 2: No Install_Command yields no Install_Request', () => {
  it('returns no requests for command lines without a supported install command', () => {
    fc.assert(
      fc.property(withoutInstall, (text) => {
        expect(parseCommandLine(text).requests).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });

  it('returns no requests and no notes for arbitrary text that does not mention an install tool', () => {
    const noTool = fc.string({ maxLength: 80 }).filter((s) => !/\b(pip|uv|npm|pnpm|yarn)\b/.test(s));
    fc.assert(
      fc.property(noTool, (text) => {
        expect(parseCommandLine(text)).toEqual({ requests: [], notes: [] });
      }),
      { numRuns: 200 },
    );
  });
});
