// SPDX-License-Identifier: AGPL-3.0-only
// check_package over the SDK's linked in-memory transport, and once over real stdio.
// Fixture mode only; no test issues a network request.

import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { makeNodeDeps } from './node-deps.js';
import { createServer } from './server.js';
import { handleCheckPackage } from './tools/check-package.js';

const CAPTURED_AT = '2026-12-02T10:59:00.560Z';
const clock = { now: () => Date.parse(CAPTURED_AT) };

const clients: Client[] = [];
afterEach(async () => {
  while (clients.length) await clients.pop()?.close();
});

async function connect(): Promise<Client> {
  const deps = makeNodeDeps({ env: { NECROPOLIS_FIXTURES: '1' }, clock });
  const server = createServer(deps);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  clients.push(client);
  return client;
}

interface Structured {
  state: string;
  contaminated: boolean;
  ringCount: number;
  evidence: { fact: string; source_url: string; observed_at: string }[];
  successor?: { name: string; source_url: string };
}

describe('check_package (in-memory transport, fixture mode)', () => {
  it('lists the tool', async () => {
    const client = await connect();
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name)).toContain('check_package');
  });

  it('request is a wreck with evidence and successor got', async () => {
    const client = await connect();
    const res = await client.callTool({
      name: 'check_package',
      arguments: { ecosystem: 'npm', name: 'request' },
    });
    expect(res.isError).toBeFalsy();
    const s = res.structuredContent as unknown as Structured;
    expect(s.state).toBe('wreck');
    expect(s.evidence.length).toBeGreaterThan(0);
    expect(s.evidence.every((e) => e.source_url.startsWith('https://'))).toBe(true);
    expect(s.successor?.name).toBe('got');
    expect(s.successor?.source_url).toMatch(/^https:\/\//);
  });

  it('undici is alive', async () => {
    const client = await connect();
    const res = await client.callTool({
      name: 'check_package',
      arguments: { ecosystem: 'npm', name: 'undici' },
    });
    const s = res.structuredContent as unknown as Structured;
    expect(s.state).toBe('alive');
    expect(s.contaminated).toBe(false);
  });

  it('returns a tool error for a bad ecosystem or name and keeps serving', async () => {
    const client = await connect();
    for (const args of [
      { ecosystem: 'cargo', name: 'serde' },
      { ecosystem: 'npm', name: 'Bad Name!' },
      { ecosystem: 'pypi', name: '-nope' },
    ]) {
      let isError = false;
      try {
        const res = await client.callTool({ name: 'check_package', arguments: args });
        isError = res.isError === true;
      } catch {
        isError = true; // a protocol-level rejection is still an error, not a crash
      }
      expect(isError).toBe(true);
    }
    const ok = await client.callTool({
      name: 'check_package',
      arguments: { ecosystem: 'npm', name: 'undici' },
    });
    expect(ok.isError).toBeFalsy();
  });
});

describe('check_package handler', () => {
  it('returns plain-text tool errors, never throws', async () => {
    const deps = makeNodeDeps({ env: { NECROPOLIS_FIXTURES: '1' }, clock });
    const res = await handleCheckPackage({ ecosystem: 'ruby', name: 'rails' }, deps);
    expect(res.isError).toBe(true);
    const boom = await handleCheckPackage({ ecosystem: 'npm', name: 'x' }, deps, async () => {
      throw new Error('boom\u0007');
    });
    expect(boom.isError).toBe(true);
    expect(JSON.stringify(boom.content)).not.toContain('\\u0007');
  });

  it('strips control characters and withholds non-http URLs', async () => {
    const deps = makeNodeDeps({ env: { NECROPOLIS_FIXTURES: '1' }, clock });
    const res = await handleCheckPackage({ ecosystem: 'npm', name: 'x' }, deps, async () => ({
      entry: { name: 'x', ecosystem: 'npm' },
      state: 'wreck',
      contaminated: false,
      ringCount: 0,
      evidence: [{ fact: 'a\u001b[31mb\nc', source_url: 'javascript:alert(1)', observed_at: CAPTURED_AT }],
      epitaph: '',
    }));
    const s = res.structuredContent as unknown as Structured;
    expect(s.evidence[0]?.fact).toBe('a[31mbc');
    expect(s.evidence[0]?.source_url).toBe('(link withheld)');
  });
});

describe('necropolis-mcp over real stdio', () => {
  it('answers one check_package call in fixture mode, from the repo root', async () => {
    const bin = fileURLToPath(new URL('../bin/necropolis-mcp.js', import.meta.url));
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bin],
      cwd: root,
      env: { ...(process.env as Record<string, string>), NECROPOLIS_FIXTURES: '1' },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'smoke', version: '0.0.0' });
    await client.connect(transport);
    try {
      const res = await client.callTool({
        name: 'check_package',
        arguments: { ecosystem: 'npm', name: 'request' },
      });
      const s = res.structuredContent as unknown as Structured;
      expect(s.state).toBe('wreck');
      expect(s.successor?.name).toBe('got');
    } finally {
      await client.close();
    }
  }, 30_000);
});
