// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HOOK_PATH = fileURLToPath(new URL('../../../.kiro/hooks/deps-gate.json', import.meta.url));

interface HookFile {
  version: string;
  hooks: Array<{
    name: string;
    description: string;
    trigger: string;
    matcher: string;
    action: { type: string; command: string };
    timeout: number;
  }>;
}

const file = JSON.parse(readFileSync(HOOK_PATH, 'utf8')) as HookFile;

describe('.kiro/hooks/deps-gate.json', () => {
  it('has version v1 and exactly one hook', () => {
    expect(file.version).toBe('v1');
    expect(file.hooks).toHaveLength(1);
  });

  it('declares the deps-gate PreToolUse shell command hook', () => {
    const hook = file.hooks[0]!;
    expect(hook.name).toBe('deps-gate');
    expect(hook.description).toBe(
      'Blocks installs of dead or contaminated packages and names a successor',
    );
    expect(hook.trigger).toBe('PreToolUse');
    expect(hook.matcher).toBe('shell');
    expect(hook.action.type).toBe('command');
    expect(hook.action.command).toBe('node packages/gate/bin/gate.js hook-check');
    expect(hook.timeout).toBe(15);
  });

  it('does not reference packages/mcp', () => {
    expect(file.hooks[0]!.action.command).not.toMatch(/packages[\\/]mcp/);
  });
});
