// SPDX-License-Identifier: AGPL-3.0-only
// audit_manifest: one manifest, one Core audit, one Core Markdown report. No scoring here.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { audit as coreAudit, renderMarkdown } from '@necropolis/core';
import type { AuditResult, CoreDeps, ManifestKind } from '@necropolis/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { errorFrom, plainText, toolError } from '../errors.js';

/** Largest manifest accepted, in bytes. Core caps the package count; this caps the text. */
const MAX_MANIFEST_BYTES = 1_000_000;

// `kind` and the content/path exclusivity are checked in the handler so that bad input
// is always a tool error result (Req 10.6), whatever the SDK does with schema failures.
export const auditManifestInputShape = {
  kind: z.string().describe('"requirements.txt" or "package.json"'),
  content: z.string().optional().describe('Manifest text. Give exactly one of content or path'),
  path: z
    .string()
    .optional()
    .describe('Manifest file path, relative to the server working directory (the workspace root) or absolute'),
};

// The result is the Core AuditResult, validated against Core's audit-schema.json by
// Core itself; it is not redefined here.
export const auditManifestOutputShape = {
  result: z.any().describe('Core AuditResult (packages/core/src/audit-schema.json)'),
  markdown: z.string().describe('Core Markdown report'),
};

export interface AuditManifestArgs {
  kind: string;
  content?: string | undefined;
  path?: string | undefined;
}

type AuditFn = typeof coreAudit;

export async function handleAuditManifest(
  args: AuditManifestArgs,
  deps: CoreDeps,
  run: AuditFn = coreAudit,
  cwd: string = process.cwd(),
): Promise<CallToolResult> {
  try {
    if (args.kind !== 'requirements.txt' && args.kind !== 'package.json') {
      return toolError(
        `kind must be "requirements.txt" or "package.json", got "${plainText(String(args.kind)).slice(0, 40)}"`,
      );
    }
    const kind: ManifestKind = args.kind;

    const hasContent = args.content !== undefined;
    const hasPath = args.path !== undefined;
    if (hasContent === hasPath) {
      return toolError(
        hasContent ? 'give either content or path, not both' : 'give one of content or path',
      );
    }

    let text: string;
    if (hasContent) {
      text = args.content as string;
    } else {
      const target = path.resolve(cwd, args.path as string);
      try {
        text = await readFile(target, 'utf8');
      } catch {
        return toolError(`cannot read manifest at path "${plainText(String(args.path)).slice(0, 120)}"`);
      }
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_MANIFEST_BYTES) {
      return toolError(`manifest is larger than ${MAX_MANIFEST_BYTES} bytes`);
    }

    const result: AuditResult = await run(text, kind, deps);
    const markdown = renderMarkdown(result);
    const structured = { result, markdown };
    return { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured };
  } catch (err) {
    return errorFrom(err);
  }
}
