// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type { CheckPackageResult, CoreDeps } from '@necropolis/core';
import { runGate } from './gate.js';
import type { CheckPackageFn } from './gate.js';
import { validateNpmName, validatePypiName, validateVersion } from './validate-name.js';

// Feature: mcp-gate, Property 5: Validated names only reach a request
// **Validates: Requirements 2.3, 2.5**

const deps: CoreDeps = {
  fetch: async () => {
    throw new Error('network must not be used');
  },
  clock: { now: () => 0 },
  cache: { get: () => undefined, set: () => undefined },
};

const clean = (name: string): CheckPackageResult => ({
  entry: { name, ecosystem: 'npm' },
  state: 'alive',
  contaminated: false,
  ringCount: 0,
  evidence: [],
  epitaph: '',
});

const hostileName = fc.oneof(
  fc.string({ maxLength: 30 }),
  fc.constantFrom('../etc/passwd', 'a b', 'UPPER', '@scope', '@/x', 'x/y/z', '-leading', 'a;b', 'a$b', 'a`b`', 'a\u0000b', 'é', '.hidden', '_x', 'x'.repeat(300)),
  fc.stringMatching(/^[a-z][a-z0-9._-]{0,12}$/),
);
const hostileVersion = fc.oneof(fc.string({ maxLength: 12 }), fc.constantFrom('1.0.0', '1.2.3-beta.1', '1.0', '^1.0.0', 'latest', '01.2.3'));

const quoted = (s: string): string => `"${s.replace(/["$`\\\n\r]/g, '')}"`;

describe('Property 5: Validated names only reach a request', () => {
  it('calls the lookup only with names and versions that pass validation', () =>
    fc.assert(
      fc.asyncProperty(
        fc.constantFrom('pip install', 'uv add', 'npm install', 'pnpm add', 'yarn add'),
        fc.array(fc.tuple(hostileName, fc.option(hostileVersion, { nil: undefined })), { minLength: 1, maxLength: 4 }),
        async (head, packages) => {
          const npm = head !== 'pip install' && head !== 'uv add';
          const seen: Array<{ ecosystem: string; name: string; version: string | undefined }> = [];
          const lookup: CheckPackageFn = async (ecosystem, name, version) => {
            seen.push({ ecosystem, name, version });
            return clean(name);
          };
          const args = packages
            .map(([n, v]) => quoted(v === undefined ? n : npm ? `${n}@${v}` : `${n}==${v}`))
            .join(' ');
          const result = await runGate(`${head} ${args}`, deps, { checkPackage: lookup });

          for (const call of seen) {
            const verdict = call.ecosystem === 'pypi' ? validatePypiName(call.name) : validateNpmName(call.name);
            expect(verdict.ok).toBe(true);
            expect(verdict.normalizedName).toBe(call.name);
            if (call.version !== undefined) {
              expect(validateVersion(call.ecosystem as 'pypi' | 'npm', call.version).version).toBe(call.version);
            }
          }
          // Every request is either looked up or recorded as invalid with a Note, never silently dropped.
          const invalid = result.checks.filter((c) => c.state === 'invalid');
          expect(seen.length + invalid.length).toBe(result.checks.length);
          if (invalid.length > 0) expect(result.notes.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 300 },
    ));
});
