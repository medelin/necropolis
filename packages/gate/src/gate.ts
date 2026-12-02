// SPDX-License-Identifier: AGPL-3.0-only
// Gate orchestration: parse, validate, ask the Core, assemble the verdict.
// No scoring and no age threshold lives here; the Core decides every state.

import { checkPackage as coreCheckPackage } from '@necropolis/core';
import type { CoreDeps } from '@necropolis/core';
import { parseCommandLine } from './parse-command.js';
import { validateNpmName, validatePypiName, validateVersion } from './validate-name.js';
import type { GateResult, InstallRequest, PackageCheck, ParseNote } from './types.js';

export type { GateResult, PackageCheck, Verdict } from './types.js';

export type CheckPackageFn = typeof coreCheckPackage;

export interface RunGateOptions {
  /** Replaces the Core lookup. Used by tests; defaults to the Core `checkPackage`. */
  checkPackage?: CheckPackageFn;
}

/** `wreck` or `contaminated` blocks. alive, adrift, unknown and invalid never block alone. */
export function isBlocked(check: Pick<PackageCheck, 'state' | 'contaminated'>): boolean {
  if (check.state === 'invalid') return false;
  if (check.state === 'wreck') return true;
  return check.contaminated;
}

function label(request: InstallRequest): string {
  return request.version !== undefined ? `${request.name}@${request.version}` : request.name;
}

/** One Note per distinct text: a package named twice must not repeat its Notes. */
function uniqueNotes(notes: ParseNote[]): ParseNote[] {
  const seen = new Set<string>();
  return notes.filter((n) => (seen.has(n.text) ? false : (seen.add(n.text), true)));
}

export async function runGate(
  commandLine: string,
  deps: CoreDeps,
  options?: RunGateOptions,
): Promise<GateResult> {
  try {
    const lookup = options?.checkPackage ?? coreCheckPackage;
    const parsed = parseCommandLine(commandLine);
    const notes: ParseNote[] = [...parsed.notes];
    const checks: PackageCheck[] = [];

    for (const request of parsed.requests) {
      const nameResult =
        request.ecosystem === 'pypi' ? validatePypiName(request.name) : validateNpmName(request.name);

      if (!nameResult.ok || nameResult.normalizedName === undefined) {
        if (nameResult.note) notes.push(nameResult.note);
        checks.push({
          request,
          state: 'invalid',
          contaminated: false,
          ringCount: 0,
          evidence: [],
          blocked: false,
        });
        continue;
      }

      const versionResult = validateVersion(request.ecosystem, request.version);
      if (versionResult.note) notes.push(versionResult.note);

      const result = await lookup(
        request.ecosystem,
        nameResult.normalizedName,
        versionResult.version,
        deps,
      );

      const check: PackageCheck = {
        request,
        state: result.state,
        contaminated: result.contaminated,
        ringCount: result.ringCount,
        evidence: result.evidence,
        blocked: false,
      };
      if (result.successor) check.successor = result.successor;
      check.blocked = isBlocked(check);
      checks.push(check);

      if (result.state === 'unknown') {
        const facts = result.evidence.map((e) => e.fact).join('; ');
        notes.push({
          text: `${label(request)}: no signal${facts ? ` (${facts})` : ''}; not blocked`,
        });
      }
      if (versionResult.version === undefined) {
        notes.push({ text: `${label(request)}: not checked for vulnerabilities (no pinned version)` });
      }
    }

    return {
      verdict: checks.some((c) => c.blocked) ? 'block' : 'allow',
      checks,
      notes: uniqueNotes(notes),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      verdict: 'allow',
      checks: [],
      notes: [{ text: `internal error, gate failed open: ${message}` }],
      internalError: message,
    };
  }
}
