// SPDX-License-Identifier: AGPL-3.0-only
// `gate audit` tests. Fixture mode only; no test issues a network request.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { runCli } from './cli.js';

const CAPTURED_AT = '2026-12-02T10:59:00.560Z';
const clock = { now: () => Date.parse(CAPTURED_AT) };
const env = { NECROPOLIS_FIXTURES: '1' };
const FIXTURES = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'necropolis-audit-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

async function run(argv: string[]) {
  let out = '';
  let err = '';
  const code = await runCli({
    argv,
    env,
    clock,
    readStdin: async () => '',
    stdout: (t) => {
      out += t;
    },
    stderr: (t) => {
      err += t;
    },
  });
  return { code, out, err };
}

describe('gate audit (fixture mode)', () => {
  it('audits the sample package.json and prints the Markdown report', async () => {
    // The sample file is not named package.json, so copy it under the accepted name.
    const dir = mkdtempSync(join(tmp, 'a-'));
    const { readFileSync } = await import('node:fs');
    writeFileSync(join(dir, 'package.json'), readFileSync(join(FIXTURES, 'sample-package.json')));
    const r = await run(['audit', join(dir, 'package.json')]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('request');
    expect(r.out).toContain('registry.npmjs.org/request');
  });

  it('audits the sample requirements.txt', async () => {
    const dir = mkdtempSync(join(tmp, 'b-'));
    const { readFileSync } = await import('node:fs');
    writeFileSync(join(dir, 'requirements.txt'), readFileSync(join(FIXTURES, 'sample-requirements.txt')));
    const r = await run(['audit', join(dir, 'requirements.txt')]);
    expect(r.code).toBe(0);
    expect(r.out.length).toBeGreaterThan(0);
  });

  it('prints the Core 150-package warning', async () => {
    const dir = mkdtempSync(join(tmp, 'c-'));
    const dependencies: Record<string, string> = {};
    for (let i = 0; i < 152; i++) dependencies[`no-such-pkg-${i}`] = '1.0.0';
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies }));
    const r = await run(['audit', join(dir, 'package.json')]);
    expect(r.code).toBe(0);
    expect(r.err).toContain('Omitted 2 packages (limit 150)');
  });

  it('rejects a missing path, an unreadable path and an unsupported file name with usage and exit 1', async () => {
    for (const argv of [
      ['audit'],
      ['audit', join(tmp, 'nope', 'package.json')],
      ['audit', join(FIXTURES, 'sample-package.json')],
      ['audit', join(tmp, 'poetry.lock')],
    ]) {
      const r = await run(argv);
      expect(r.code).toBe(1);
      expect(r.err).toContain('usage:');
      expect(r.out).toBe('');
    }
  });
});
