// SPDX-License-Identifier: AGPL-3.0-only
// necropolis-mcp: stdio MCP server. stdout carries the protocol only; logs go to stderr.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CoreDeps } from '@necropolis/core';
import { makeNodeDeps } from './node-deps.js';
import {
  checkPackageInputShape,
  checkPackageOutputShape,
  handleCheckPackage,
} from './tools/check-package.js';

import {
  auditManifestInputShape,
  auditManifestOutputShape,
  handleAuditManifest,
} from './tools/audit-manifest.js';

export function createServer(deps: CoreDeps): McpServer {
  const server = new McpServer({ name: 'necropolis-mcp', version: '0.0.1' });
  server.registerTool(
    'check_package',
    {
      description:
        'Check one PyPI or npm package: state (alive, adrift, wreck, unknown), contamination, evidence with sources, and a suggested successor.',
      inputSchema: checkPackageInputShape,
      outputSchema: checkPackageOutputShape,
    },
    (args) => handleCheckPackage(args, deps),
  );
  server.registerTool(
    'audit_manifest',
    {
      description:
        'Audit a requirements.txt or package.json (direct dependencies only). Give exactly one of content or path. Returns the audit result and a Markdown report.',
      inputSchema: auditManifestInputShape,
      outputSchema: auditManifestOutputShape,
    },
    (args) => handleAuditManifest(args, deps),
  );
  return server;
}

export async function main(): Promise<void> {
  const deps = makeNodeDeps();
  for (const note of deps.notes) process.stderr.write(`necropolis-mcp: ${note}\n`);
  const server = createServer(deps);
  await server.connect(new StdioServerTransport());
  process.stderr.write('necropolis-mcp: ready on stdio\n');
}
