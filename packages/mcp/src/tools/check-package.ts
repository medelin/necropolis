// SPDX-License-Identifier: AGPL-3.0-only
// check_package: one package, one Core lookup. No scoring here; the Core decides.

import { checkPackage as coreCheckPackage } from '@necropolis/core';
import type { CoreDeps } from '@necropolis/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { errorFrom, plainText, toolError } from '../errors.js';
import { validateNpmName, validatePypiName, validateVersion } from '../validate-name.js';

// `ecosystem` and `name` are checked in the handler so that bad input is always a
// tool error result (Req 10.6), whatever the SDK does with schema failures.
export const checkPackageInputShape = {
  ecosystem: z.string().describe('"pypi" or "npm"'),
  name: z.string().min(1).max(214).describe('Package name'),
  version: z.string().optional().describe('Exact version, to check it for known vulnerabilities'),
};

const evidenceShape = z.object({
  fact: z.string(),
  source_url: z.string(),
  observed_at: z.string(),
});

export const checkPackageOutputShape = {
  state: z.enum(['alive', 'adrift', 'wreck', 'unknown']),
  contaminated: z.boolean(),
  ringCount: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  evidence: z.array(evidenceShape),
  successor: z.object({ name: z.string(), source_url: z.string() }).optional(),
};

const LINK_WITHHELD = '(link withheld)';

/** Print a URL only when it is an http(s) URL; anything else becomes "(link withheld)". */
function safeLink(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return plainText(url);
  } catch {
    // fall through
  }
  return LINK_WITHHELD;
}

export interface CheckPackageArgs {
  ecosystem: string;
  name: string;
  version?: string | undefined;
}

type CheckFn = typeof coreCheckPackage;

export async function handleCheckPackage(
  args: CheckPackageArgs,
  deps: CoreDeps,
  lookup: CheckFn = coreCheckPackage,
): Promise<CallToolResult> {
  try {
    if (args.ecosystem !== 'pypi' && args.ecosystem !== 'npm') {
      return toolError(`ecosystem must be "pypi" or "npm", got "${plainText(String(args.ecosystem)).slice(0, 40)}"`);
    }
    const ecosystem = args.ecosystem;
    const nameResult = ecosystem === 'pypi' ? validatePypiName(args.name) : validateNpmName(args.name);
    if (!nameResult.ok || nameResult.normalizedName === undefined) {
      return toolError(nameResult.note?.text ?? 'invalid package name');
    }
    const versionResult = validateVersion(ecosystem, args.version);

    const result = await lookup(ecosystem, nameResult.normalizedName, versionResult.version, deps);

    const structured: {
      state: typeof result.state;
      contaminated: boolean;
      ringCount: 0 | 1 | 2 | 3;
      evidence: { fact: string; source_url: string; observed_at: string }[];
      successor?: { name: string; source_url: string };
    } = {
      state: result.state,
      contaminated: result.contaminated,
      ringCount: result.ringCount,
      evidence: result.evidence.map((e) => ({
        fact: plainText(e.fact),
        source_url: safeLink(e.source_url),
        observed_at: plainText(e.observed_at),
      })),
    };
    if (result.successor) {
      structured.successor = {
        name: plainText(result.successor.name),
        source_url: safeLink(result.successor.source_url),
      };
    }
    const notes = [versionResult.note?.text].filter((n): n is string => n !== undefined);
    if (versionResult.version === undefined) notes.push('not checked for vulnerabilities (no exact version)');
    const text = JSON.stringify(notes.length ? { ...structured, notes: notes.map(plainText) } : structured);
    return { content: [{ type: 'text', text }], structuredContent: structured };
  } catch (err) {
    return errorFrom(err);
  }
}
