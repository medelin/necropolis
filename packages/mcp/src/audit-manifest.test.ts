// SPDX-License-Identifier: AGPL-3.0-only
// audit_manifest over the SDK's linked in-memory transport, in fixture mode (no network),
// plus the repository rules for the MCP registration and the gate/mcp separation.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Ajv } from 'ajv';
import { default as addFormats } from 'ajv-formats';
import { afterEach, describe, expect, it } from 'vitest';
import { makeNodeDeps } from './node-deps.js';
import { createServer } from './server.js';
import { handleAuditManifest } from './tools/audit-manifest.js';

const CAPTURED_AT = '2026-12-02T10:59:00.560Z';
const clock = { now: () => Date.parse(CAPTURED_AT) };

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SAMPLE = join(ROOT, 'fixtures', 'sample-package.json');
const SCHEMA_PATH = join(ROOT, 'packages', 'core', 'src', 'audit-schema.json');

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

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats.default ? addFormats.default(ajv) : (addFormats as unknown as (a: Ajv) => void)(ajv);
const validateResult = ajv.compile(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as object);

interface Structured {
  result: { summary: Record<string, number>; packages: { state: string }[]; warnings: string[] };
  markdown: string;
}

function expectValidAudit(s: Structured): void {
  expect(validateResult(s.result), JSON.stringify(validateResult.errors)).toBe(true);
  expect(s.result.packages.length).toBe(15);
  expect(typeof s.markdown).toBe('string');
  expect(s.markdown.length).toBeGreaterThan(0);
}

async function callAudit(client: Client, args: Record<string, unknown>) {
  try {
    return await client.callTool({ name: 'audit_manifest', arguments: args });
  } catch {
    return { isError: true as const }; // a protocol-level rejection is still an error, not a crash
  }
}

describe('audit_manifest (in-memory transport, fixture mode)', () => {
  it('lists the tool', async () => {
    const client = await connect();
    expect((await client.listTools()).tools.map((t) => t.name)).toContain('audit_manifest');
  });

  it('audits the sample manifest given as content', async () => {
    const client = await connect();
    const content = readFileSync(SAMPLE, 'utf8');
    const res = await client.callTool({ name: 'audit_manifest', arguments: { kind: 'package.json', content } });
    expect(res.isError).toBeFalsy();
    expectValidAudit(res.structuredContent as unknown as Structured);
  });

  it('audits the sample manifest given as an absolute path', async () => {
    const client = await connect();
    const res = await client.callTool({ name: 'audit_manifest', arguments: { kind: 'package.json', path: SAMPLE } });
    expect(res.isError).toBeFalsy();
    expectValidAudit(res.structuredContent as unknown as Structured);
  });

  it('resolves a relative path against the working directory', async () => {
    const deps = makeNodeDeps({ env: { NECROPOLIS_FIXTURES: '1' }, clock });
    const res = await handleAuditManifest(
      { kind: 'package.json', path: 'fixtures/sample-package.json' },
      deps,
      undefined,
      ROOT,
    );
    expect(res.isError).toBeFalsy();
    expectValidAudit(res.structuredContent as unknown as Structured);
  });

  it('returns a tool error for neither or both of content and path, and keeps serving', async () => {
    const client = await connect();
    const content = readFileSync(SAMPLE, 'utf8');
    for (const args of [
      { kind: 'package.json' },
      { kind: 'package.json', content, path: SAMPLE },
    ]) {
      expect((await callAudit(client, args)).isError).toBe(true);
    }
    const ok = await client.callTool({ name: 'audit_manifest', arguments: { kind: 'package.json', path: SAMPLE } });
    expect(ok.isError).toBeFalsy();
  });

  it('returns a tool error for a bad kind or an unreadable path and keeps serving', async () => {
    const client = await connect();
    for (const args of [
      { kind: 'Cargo.toml', content: '{}' },
      { kind: 'package.json', path: join(ROOT, 'fixtures', 'does-not-exist.json') },
    ]) {
      expect((await callAudit(client, args)).isError).toBe(true);
    }
    const ok = await client.callTool({ name: 'audit_manifest', arguments: { kind: 'package.json', path: SAMPLE } });
    expect(ok.isError).toBeFalsy();
  });
});

describe('repository rules', () => {
  it('.kiro/settings/mcp.json registers necropolis-mcp with command and args only', () => {
    const raw = readFileSync(join(ROOT, '.kiro', 'settings', 'mcp.json'), 'utf8');
    const json = JSON.parse(raw) as { mcpServers: Record<string, Record<string, unknown>> };
    const entry = json.mcpServers['necropolis-mcp'];
    expect(entry).toBeDefined();
    expect(Object.keys(entry ?? {}).sort()).toEqual(['args', 'command']);

    const forbidden = /^(env|.*token.*|.*key.*|.*secret.*)$/i;
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          expect(forbidden.test(k), `forbidden field "${k}"`).toBe(false);
          walk(v);
        }
      }
    };
    walk(json);
  });

  it('packages/gate source does not import from packages/mcp', () => {
    const files: string[] = [];
    const collect = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules') continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) collect(full);
        else if (/\.(ts|js|mjs|cjs|json)$/.test(name)) files.push(full);
      }
    };
    collect(join(ROOT, 'packages', 'gate'));
    expect(files.length).toBeGreaterThan(0);
    const importsMcp = /(@necropolis\/mcp|packages\/mcp|\.\.\/mcp\b|necropolis-mcp)/;
    for (const file of files) {
      if (file.endsWith('package.json')) continue;
      const lines = readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => /\b(import|require|from)\b/.test(l));
      for (const line of lines) expect(importsMcp.test(line), `${file}: ${line}`).toBe(false);
    }
  });
});
