// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HOOK_PATH = fileURLToPath(
  new URL('../../../.kiro/hooks/report-on-stop.json', import.meta.url),
);

interface HookFile {
  version: string;
  hooks: Array<{
    name: string;
    trigger: string;
    action: { type: string; command: string };
    timeout: number;
  }>;
}

const raw = readFileSync(HOOK_PATH, 'utf8');
const file = JSON.parse(raw) as HookFile;

describe('.kiro/hooks/report-on-stop.json', () => {
  it('has version v1 and exactly one hook', () => {
    expect(file.version).toBe('v1');
    expect(file.hooks).toHaveLength(1);
  });

  it('declares the report-on-stop Stop command hook', () => {
    const hook = file.hooks[0]!;
    expect(hook.name).toBe('report-on-stop');
    expect(hook.trigger).toBe('Stop');
    expect(hook.action.type).toBe('command');
    expect(hook.action.command).toBe('node packages/gate/bin/gate.js journal-entry');
    expect(hook.timeout).toBe(10);
  });

  it('does not record events', () => {
    expect(file.hooks[0]!.action.command).not.toContain('--record-event');
    expect(raw).not.toContain('--record-event');
  });
});
