// SPDX-License-Identifier: AGPL-3.0-only
// `gate audit <path>`: audit one manifest with the Core and print the Markdown report.
// Only files named requirements.txt or package.json are accepted. A missing, unreadable
// or unsupported path is a usage error: usage on stderr, exit 1.

import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Ctx } from './cli.js';

const KINDS = ['requirements.txt', 'package.json'] as const;
type Kind = (typeof KINDS)[number];

/** The Core warning that a manifest was cut at 150 packages. */
const CAP_WARNING = /^Omitted \d+ packages \(limit \d+\)$/;

/** Audit requests are larger than a hook check, so each may take as long as the Core allows. */
const AUDIT_REQUEST_TIMEOUT_MS = 10_000;

function lines(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}

export const AUDIT_USAGE = '  gate audit <path to requirements.txt or package.json>';

export async function auditCommand(ctx: Ctx): Promise<number> {
  const fail = (why: string): number => {
    ctx.err(lines(`gate audit: ${why}\nusage:\n${AUDIT_USAGE}`));
    return 1;
  };
  const [path, ...extra] = ctx.args;
  if (path === undefined || path === '' || extra.length > 0) {
    return fail('expected exactly one manifest path');
  }
  const name = basename(path);
  const kind = KINDS.find((k) => k === name) as Kind | undefined;
  if (kind === undefined) {
    return fail(`unsupported file name "${name}"; only requirements.txt and package.json are audited`);
  }
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    const code = e instanceof Error && 'code' in e ? String((e as { code: unknown }).code) : 'error';
    return fail(`cannot read ${path} (${code})`);
  }

  try {
    const { audit, renderMarkdown } = await import('@necropolis/core');
    const result = await audit(text, kind, await ctx.deps({ requestTimeoutMs: AUDIT_REQUEST_TIMEOUT_MS }));
    for (const w of result.warnings) if (CAP_WARNING.test(w)) ctx.err(lines(`necropolis: ${w}`));
    ctx.out(lines(renderMarkdown(result)));
    return 0;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    ctx.err(lines(`gate audit: audit failed: ${message}`));
    return 1;
  }
}
