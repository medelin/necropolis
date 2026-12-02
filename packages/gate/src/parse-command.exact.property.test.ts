// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { parseCommandLine, type InstallRequest } from './parse-command.js';

// Feature: mcp-gate, Property 1: Command-line parsing is exact (completeness and soundness)
// **Validates: Requirements 1.15**

const ARCHIVE_SUFFIXES = ['.whl', '.tar.gz', '.tgz', '.zip'];
const notArchive = (s: string): boolean => !ARCHIVE_SUFFIXES.some((x) => s.toLowerCase().endsWith(x));

const ALNUM = [...'abcdefghijklmnopqrstuvwxyz0123456789'];
const UPPER = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const alnumChar = fc.constantFrom(...ALNUM);
const letter = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ');
const alnumAny = fc.constantFrom(...ALNUM, ...UPPER);

/** One generated install invocation, with the requests it must yield. */
interface Install {
  text: string;
  expected: InstallRequest[];
}

const normalisePypi = (n: string): string => n.toLowerCase().replace(/[-_.]+/g, '-');

// --- pypi ---------------------------------------------------------------

const pypiName = fc
  .tuple(letter, fc.array(fc.constantFrom(...ALNUM, ...UPPER, '.', '_', '-'), { maxLength: 10 }), alnumAny)
  .map(([a, mid, z]) => a + mid.join('') + z)
  .filter(notArchive);

const extraName = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,6}$/);
const pypiExtras = fc.option(fc.array(extraName, { minLength: 1, maxLength: 3 }), { nil: undefined });

const pypiExactVersion = fc
  .tuple(fc.nat(30), fc.nat(30), fc.option(fc.nat(30), { nil: undefined }), fc.option(fc.constantFrom('a1', 'b2', 'rc1', '.post1', '.dev0'), { nil: undefined }))
  .map(([a, b, c, suf]) => `${a}.${b}${c === undefined ? '' : '.' + c}${suf ?? ''}`);

type PypiSpec =
  | { kind: 'bare' }
  | { kind: 'pin'; version: string }
  | { kind: 'range'; op: string; version: string };

const pypiSpec: fc.Arbitrary<PypiSpec> = fc.oneof(
  fc.constant<PypiSpec>({ kind: 'bare' }),
  pypiExactVersion.map<PypiSpec>((version) => ({ kind: 'pin', version })),
  fc
    .tuple(fc.constantFrom('>=', '<=', '~=', '!=', '>', '<'), pypiExactVersion)
    .map<PypiSpec>(([op, version]) => ({ kind: 'range', op, version })),
);

const pypiPackage = fc
  .tuple(pypiName, pypiExtras, pypiSpec, fc.boolean())
  .map(([name, extras, spec, quote]): { text: string; req: InstallRequest } => {
    let text = name + (extras ? `[${extras.join(',')}]` : '');
    const req: InstallRequest = { ecosystem: 'pypi', name: normalisePypi(name) };
    if (spec.kind === 'pin') {
      text += `==${spec.version}`;
      req.version = spec.version;
    } else if (spec.kind === 'range') {
      text += `${spec.op}${spec.version}`;
    }
    // Specifiers with < or > must be quoted in a real shell; quoting is always legal.
    if (quote || spec.kind === 'range') text = `"${text}"`;
    return { text, req };
  });

const pypiFlag = fc.constantFrom(
  '--upgrade',
  '-U',
  '-q',
  '--no-cache-dir',
  '--user',
  '--pre',
  '--index-url https://example.org/simple',
  '--extra-index-url https://example.org/extra',
  '-c constraints.txt',
);

// --- npm ----------------------------------------------------------------

const npmPart = fc
  .tuple(fc.constantFrom(...ALNUM), fc.array(fc.constantFrom(...ALNUM, '-', '_', '.'), { maxLength: 10 }))
  .map(([a, rest]) => a + rest.join(''));

const npmName = fc
  .tuple(fc.option(npmPart, { nil: undefined }), npmPart)
  .map(([scope, name]) => (scope === undefined ? name : `@${scope}/${name}`))
  .filter(notArchive);

const semver = fc
  .tuple(fc.nat(30), fc.nat(30), fc.nat(30), fc.option(fc.constantFrom('beta.1', 'rc.2', 'alpha'), { nil: undefined }))
  .map(([a, b, c, pre]) => `${a}.${b}.${c}${pre === undefined ? '' : '-' + pre}`);

interface NpmSel {
  text: string;
  version?: string;
}
const npmSelector: fc.Arbitrary<NpmSel> = fc.oneof(
  fc.constant<NpmSel>({ text: '' }),
  semver.map<NpmSel>((v) => ({ text: `@${v}`, version: v })),
  fc.constantFrom('latest', 'next', '^4.1.0', '~1.2.0', '4.x', '>=1.0.0').map<NpmSel>((s) => ({ text: `@${s}` })),
);

const npmPackage = fc.tuple(npmName, npmSelector).map(([name, sel]): { text: string; req: InstallRequest } => {
  const req: InstallRequest = { ecosystem: 'npm', name };
  if (sel.version !== undefined) req.version = sel.version;
  return { text: name + sel.text, req };
});

const npmFlag = fc.constantFrom(
  '--save-dev',
  '-D',
  '-g',
  '--save-exact',
  '-E',
  '--legacy-peer-deps',
  '--registry https://registry.example.org/',
  '--prefix ./app',
);

// --- invocations ---------------------------------------------------------

const prefix = fc.constantFrom('', '', 'sudo ', 'NODE_ENV=production ', 'CI=1 sudo ');

function installOf<P extends { text: string; req: InstallRequest }>(
  heads: readonly string[],
  pkg: fc.Arbitrary<P>,
  flag: fc.Arbitrary<string>,
): fc.Arbitrary<Install> {
  return fc
    .tuple(
      prefix,
      fc.constantFrom(...heads),
      fc.array(fc.tuple(fc.array(flag, { maxLength: 2 }), pkg), { minLength: 1, maxLength: 4 }),
      fc.array(flag, { maxLength: 2 }),
    )
    .map(([pre, head, items, trailing]) => {
      const args: string[] = [];
      for (const [flags, p] of items) args.push(...flags, p.text);
      args.push(...trailing);
      return { text: `${pre}${head} ${args.join(' ')}`, expected: items.map(([, p]) => p.req) };
    });
}

const installInvocation: fc.Arbitrary<Install> = fc.oneof(
  installOf(['pip install', 'uv add'], pypiPackage, pypiFlag),
  installOf(['npm install', 'npm i', 'pnpm add', 'yarn add'], npmPackage, npmFlag),
);

/** Segments that name no install of a supported tool: they must yield nothing. */
const extraSegment: fc.Arbitrary<Install> = fc
  .constantFrom(
    'echo done',
    'cd app',
    'ls -la',
    'git status',
    'pip freeze',
    'npm test',
    'npm install',
    'yarn',
    'pnpm run build',
    'cat requirements.txt',
    'uv sync',
  )
  .map((text) => ({ text, expected: [] }));

const separator = fc.constantFrom(' && ', ' || ', '; ', ' | ', '\n');

const commandLine = fc
  .array(fc.oneof({ weight: 3, arbitrary: installInvocation }, { weight: 1, arbitrary: extraSegment }), {
    minLength: 1,
    maxLength: 6,
  })
  .chain((segments) =>
    fc.array(separator, { minLength: segments.length - 1, maxLength: segments.length - 1 }).map((seps) => {
      let text = segments[0]!.text;
      for (let i = 1; i < segments.length; i++) text += seps[i - 1]! + segments[i]!.text;
      return { text, expected: segments.flatMap((s) => s.expected) };
    }),
  );

describe('Property 1: Command-line parsing is exact (completeness and soundness)', () => {
  it('returns exactly the generated packages, in order', () => {
    fc.assert(
      fc.property(commandLine, ({ text, expected }) => {
        const parsed = parseCommandLine(text);
        expect(parsed.requests).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });
});
