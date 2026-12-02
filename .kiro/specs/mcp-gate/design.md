# Design Document — `mcp-gate`

## Overview

`mcp-gate` keeps a dead or contaminated package out of a project at install time. It is four independent pieces that share the `packages/core` engine built by `core-analysis`:

1. **`packages/gate`** — a Node CLI (`gate`) that parses a shell command line as text, validates the package names it finds, asks Core for each package's state, and prints an `allow`/`block` verdict with evidence and a successor.
2. **`.kiro/hooks/deps-gate.json`** — a Pre Tool Use command hook that runs `gate` before the agent's shell tool executes, and blocks the call on exit code 2.
3. **`.kiro/hooks/report-on-stop.json`** — a `Stop` command hook that appends an entry to `docs/kiro-journal.md` for each turn in which a file changed. It runs no program: it reads files and directory metadata only (Req 9.11).
4. **`packages/mcp`** — a thin stdio MCP server (`necropolis-mcp`) exposing `check_package` and `audit_manifest`. It can be deleted without affecting 1–3.

Nothing here adds scoring rules. The Gate and the MCP server call `audit()` and the per-entry registry/scoring functions already exported (or to be exported) from `packages/core`; they never re-implement the alive/adrift/wreck/unknown/contaminated decision.

## Architecture

```mermaid
graph TD
    subgraph Agent session
        Shell[Shell tool call:\nnpm install / pip install / ...]
        HookDeps[deps-gate.json\nPreToolUse, command]
        HookReport[report-on-stop.json\nStop, command]
    end

    subgraph packages/gate [Node CLI: gate]
        CmdParser[Command_Parser\nparse-command.ts]
        NameValidate[Name validation\nvalidate.ts]
        GateCore[gate.ts\norchestration]
        Render[render.ts\nmessages]
        FileCache[FileCache\n~/.cache/necropolis/]
    end

    subgraph packages/core [shared pure engine]
        Audit[audit / per-package lookup]
        Scorer[scorer]
        SafeUrl[safeRegistryUrl]
        Successors[successors/lookup]
    end

    subgraph packages/mcp [necropolis-mcp, stdio]
        McpServer[server.ts]
        McpTools[tools/check-package.ts\ntools/audit-manifest.ts]
    end

    Shell -- "stdin: hook event JSON" --> HookDeps
    HookDeps -- "spawns" --> GateCore
    GateCore --> CmdParser --> NameValidate --> GateCore
    GateCore --> Audit
    Audit --> Scorer
    Audit --> SafeUrl
    Audit --> Successors
    GateCore --> FileCache
    GateCore --> Render
    Render -- "exit 2 + stderr" --> HookDeps
    HookDeps -- "blocks / allows" --> Shell

    HookReport --> Journal[docs/kiro-journal.md]

    McpServer --> McpTools --> Audit
    McpServer -. "stdio, optional" .-> AgentClient[Any MCP client]
```

Import direction matches `structure.md`: `gate` and `mcp` depend on `core`; `core` never imports from either.

## Components and Interfaces

### `packages/gate` module layout

```
packages/gate/
├── package.json              # name "@necropolis/gate", bin: { "gate": "./bin/gate.js" }
├── tsconfig.json
├── bin/
│   └── gate.js                # plain-JS shebang shim; imports src/cli.ts (see Build and Run Approach)
├── src/
│   ├── cli.ts                  # argv parsing: check | audit | hook-check | journal-entry | <command line> | --json
│   ├── parse-command.ts        # Command_Parser (pure, no Node API) → Req 1
│   ├── validate-name.ts        # per-ecosystem name/version validation (pure) → Req 2
│   ├── gate.ts                 # runGate(): orchestration, verdict assembly → Req 3, 4
│   ├── render.ts                # message templates, escaping (pure) → Req 5
│   ├── file-cache.ts            # Node Cache impl: ~/.cache/necropolis/ → Req 6
│   ├── node-deps.ts             # Node CoreDeps factory (fetch/clock/cache/fixtureMode)
│   ├── journal.ts               # journal-entry orchestration: event parsing, window, entry formatting, append → Req 9.1–9.10
│   ├── head-reader.ts           # `.git/HEAD` reader: branch or commit as plain text, no program → Req 9.11.3
│   ├── bounded-walk.ts          # bounded, symlink-free file-system walk by mtime → Req 9.11.4–9.11.6
│   └── types.ts                 # Install_Request, Verdict, GateResult
└── (tests) *.test.ts next to each module above
```

- `parse-command.ts` and `validate-name.ts` are pure string → data functions with no imports from `node:*`; they are unit- and property-tested without a Node runtime assumption, matching the project's "pure engine" style even though they ship inside the Node-only `gate` package.
- `journal.ts`, `head-reader.ts` and `bounded-walk.ts` are Node-only (`node:fs`, `node:path`). None of them, and no other non-test file in `packages/gate/src` or `packages/mcp/src`, imports `child_process` (Req 9.11.1). Their tests are `journal.test.ts`, `head-reader.test.ts` and `bounded-walk.test.ts`, next to them. There is no `git.ts` and no `git.test.ts`.
- `node-deps.ts`, `file-cache.ts`, `bin/gate.js` and `cli.ts` are Node-only (use `node:fs`, `node:os`, `process.argv`, `process.exit`).
- `gate.ts` is the seam: it calls the pure parser/validator, then calls `@necropolis/core`'s `audit`-adjacent per-package lookup (see "Core entry point used by the gate" below), then calls the pure `render.ts`.

Public surface of `packages/gate/src`:

```ts
// parse-command.ts
export interface InstallRequest {
  ecosystem: 'pypi' | 'npm';
  name: string;              // as written on the command line, not yet validated
  version?: string;           // only when the command line pins an exact version
}
export interface ParseNote { text: string; }
export interface ParsedCommand {
  requests: InstallRequest[];
  notes: ParseNote[];
}
export function parseCommandLine(commandLine: string): ParsedCommand;

// validate-name.ts
export interface ValidationResult {
  ok: boolean;
  normalizedName?: string;   // PEP 503 name for pypi, lowercase npm name
  normalizedVersion?: string; // exact version only, or undefined if discarded
  note?: ParseNote;
}
export function validatePypiName(name: string): ValidationResult;
export function validateNpmName(name: string): ValidationResult;
export function validateVersion(ecosystem: 'pypi' | 'npm', version: string | undefined): { version?: string; note?: ParseNote };

// gate.ts
export type Verdict = 'allow' | 'block';
export interface PackageCheck {
  request: InstallRequest;
  state: import('@necropolis/core').State | 'invalid';
  contaminated: boolean;
  ringCount: 0 | 1 | 2 | 3;
  evidence: import('@necropolis/core').EvidenceItem[];
  successor?: import('@necropolis/core').Successor;
  blocked: boolean;
}
export interface GateResult {
  verdict: Verdict;
  checks: PackageCheck[];
  notes: ParseNote[];
  internalError?: string;
}
export async function runGate(commandLine: string, deps: CoreDeps): Promise<GateResult>;

// render.ts
export function renderBlockMessage(result: GateResult): string; // stderr, Req 5
export function renderAllowNotes(result: GateResult): string;   // stderr when allow + notes, Req 5.11
export function renderJson(result: GateResult): string;         // stdout --json, Req 5.9

// file-cache.ts
export function makeFileCache(cacheDir?: string): Cache; // implements core's Cache
```

### Core entry point used by the gate

`core-analysis`'s `audit()` operates on a whole manifest, not a single package. The gate needs a single-package check (`gate check`, and the per-`InstallRequest` lookups inside `runGate`). Rather than let `core-analysis` or `mcp-gate` improvise a second scoring path, this design adds one small export to `packages/core` that `core-analysis`'s own scorer and clients already support internally — `audit.ts` already has `lookupRegistry` plus `scorePackage` as separate steps:

```ts
// packages/core/src/index.ts — ADDED export, no new logic
export { checkPackage } from './check-package.js';
```

```ts
// packages/core/src/check-package.ts (new, core-analysis-owned file; mcp-gate depends on it)
export interface CheckPackageResult {
  entry: Entry;
  state: State;
  contaminated: boolean;
  ringCount: 0 | 1 | 2 | 3;
  evidence: EvidenceItem[];
  epitaph: string;
  successor?: Successor;
}

export async function checkPackage(
  ecosystem: Ecosystem,
  name: string,
  version: string | undefined,
  deps: CoreDeps
): Promise<CheckPackageResult>;
```

`checkPackage` is a thin wrapper that builds one `Entry`, reuses `lookupRegistry`-equivalent fetch logic (extracted from `audit.ts` into a shared internal helper) and `scorePackage`, and performs a single-item OSV batch lookup. It introduces no new state, no new threshold, and no new ecosystem — it is `audit()` run on a synthetic one-entry manifest, exposed because the gate and the MCP server both need per-package checks and must not duplicate scoring (requirements note in the `mcp-gate` introduction: "If `audit()` does not expose a single-package entry point, the design decides how the gate calls the Core; the gate does not duplicate scoring.").

This file is new source under `packages/core`, so it belongs to the `core-analysis` implementation surface, not `packages/gate`; this design calls it out because `mcp-gate` depends on it existing. If the `core-analysis` implementation is already complete and frozen, the task that implements this spec adds `check-package.ts` as a `core-analysis`-conformant addition (same header, same style, same tests) before wiring the gate to it.

### `packages/mcp` module layout

```
packages/mcp/
├── package.json               # name "@necropolis/mcp", bin: { "necropolis-mcp": "./bin/necropolis-mcp.js" }
├── tsconfig.json
├── bin/
│   └── necropolis-mcp.ts       # shebang entry, starts the stdio server
├── src/
│   ├── server.ts                # creates McpServer, registers tools, connects StdioServerTransport
│   ├── tools/
│   │   ├── check-package.ts     # schema + handler → core.checkPackage
│   │   └── audit-manifest.ts    # schema + handler → core.audit + core.renderMarkdown
│   ├── node-deps.ts             # shared with gate's approach: fetch/clock/FileCache
│   └── errors.ts                # maps thrown errors to MCP tool error results
└── (tests) *.test.ts next to each module above
```

`packages/mcp` reuses `packages/gate`'s `file-cache.ts` logic conceptually but each package keeps its own copy of the small Node-only glue (no new shared package is introduced; `structure.md` only names `core`, `mcp`, `gate`, `web` as top-level packages, and a third internal-only shared package would be unrequested scope). The duplication is ~30 lines (file cache get/set with mkdir + atomic write) and is kept deliberately small.

## Build and Run Approach

### What exists today

- Root `package.json`: `"workspaces": ["packages/core"]`, `"type": "module"`, `"engines": { "node": ">=26" }`, no root TypeScript devDependency.
- `packages/core/package.json`: `"main": "./src/index.ts"`, `"exports": { ".": "./src/index.ts" }` — **TypeScript source is the published entry point, not compiled output**. `tsconfig.json` has `"noEmit": true`; there is no build step for `core` today.
- `packages/core` imports itself with explicit `.js` extensions on `.ts` files (`from './audit.js'`), consistent with `moduleResolution: NodeNext`, which resolves `.js` specifiers against sibling `.ts` files when the file is run through a TypeScript-aware loader.
- `scripts/capture-fixtures.ts` is already run directly as `node scripts/capture-fixtures.ts` (per its own header comment) — this is the precedent in the repo for running a `.ts` file with plain `node` on Node 26.
- Installed Node is 26.13.0, which has stable native TypeScript type-stripping (unflagged since Node 24; type-only constructs are erased, not transformed — this matters below).

### Decision: run `.ts` files directly with Node 26's native type stripping; no build step, no bundler

**Alternatives considered:**

| Approach | Startup cost | New deps | Consistency with `core` | Workspace resolution |
|---|---|---|---|---|
| **A. Node 26 native type stripping (chosen)** | None beyond process start; no compile step | None | Matches `core`'s `"main": "./src/index.ts"` exactly | `npm` workspaces symlink `node_modules/@necropolis/core` → `packages/core`; Node resolves `.js` specifiers to sibling `.ts` via type stripping, same as `core`'s own tests already do under Vitest/`vite-node` |
| B. `tsc` build to `dist/` + `bin` pointing at compiled `.js` | Fast once built, but requires a build step before every hook invocation unless pre-built and committed/CI-built | `typescript` as a *build* dependency (already a core devDependency, so no new licence) | Diverges from `core`'s source-as-entry-point convention; would need a second build artifact convention | Standard, but adds a `dist/` folder, a `prepare`/`build` script, and a staleness risk if the hook runs against stale `dist/` after a source edit |
| C. Bundle with esbuild/Vite into a single file | Fastest possible cold start (one file, no resolution walk) | `esbuild`/`vite` already present as transitive devDependencies of `vitest`, but promoting them to a direct runtime dependency of `gate`/`mcp` is new scope not requested, and bundling obscures stack traces for a security-sensitive CLI | New dep risk | Bundler must special-case the dynamic `import()` in `fixture-fetch.ts`; already carries a `@vite-ignore` for exactly this reason, so bundling `core` is non-trivial |

**Decision: A.** Node 26 strips TypeScript type syntax natively and runs the file; no compiler, no bundler, no new dependency of any kind, and it is exactly what the repo already does for `scripts/capture-fixtures.ts`. This keeps `gate` and `mcp` consistent with `core`'s "ship `.ts` as the entry point" convention instead of introducing a second packaging story.

**Consequence — type-only syntax constraint:** Node's type-stripping *erases* type annotations but does not transform syntax; it rejects or mishandles `enum`, `namespace` (non-type), and parameter-property shorthand (`constructor(private x)`) because erasing those changes runtime behavior rather than deleting type-only text. `packages/core` already avoids these (plain interfaces, union string literal types, no enums), so no source needs to change. `gate` and `mcp` source must follow the same restriction — called out directly in each module's style: use string literal unions (`'allow' | 'block'`), not `enum`.

**Bin entries (fast hook startup):**

```json
// packages/gate/package.json
{
  "name": "@necropolis/gate",
  "type": "module",
  "bin": { "gate": "./bin/gate.js" },
  "...": "see note below on the .js bin specifier"
}
```

```js
// packages/gate/bin/gate.js  — NOT stripped, this file is plain JS (no build step needed for it)
#!/usr/bin/env node
import "../src/cli.ts";
```

The `bin` field and the shebang file itself must be a file Node can run without any flag — as of Node 22.6+ (and unflagged in 26) `node` auto-detects `.ts` and strips types, but `npm`-installed `bin` symlinks must point at a file with a valid shebang; a plain `.js` shim with a one-line `import` of the real `.ts` entry avoids any ambiguity about whether the package manager invokes the bin file through `node` with the right flags. The shim itself contains no type syntax, so it needs no stripping. `bin/necropolis-mcp.js` for `packages/mcp` follows the identical one-line-shim pattern.

**Import specifier extensions:** every relative import inside `packages/gate/src` and `packages/mcp/src` uses the explicit `.js` extension on a `.ts` file, exactly like `packages/core`, to satisfy `moduleResolution: NodeNext`/`Node16` and native stripping's requirement that the specifier resolve the same way whether or not a type-checker is involved.

**Workspace resolution:** the root `package.json` workspaces array gains `"packages/gate"` and `"packages/mcp"` alongside the existing `"packages/core"`. `npm install` at the root links `node_modules/@necropolis/{gate,mcp}` and `node_modules/.bin/{gate,necropolis-mcp}` the same way it already links `@necropolis/core`. No new runtime dependency is added to either package; `packages/gate/package.json` and `packages/mcp/package.json` declare `"@necropolis/core": "*"` as a workspace dependency (resolved via the npm workspace symlink, not the registry) plus `@modelcontextprotocol/sdk` (MIT) for `mcp` only.

**Startup-time consideration for the hook:** `deps-gate.json` runs on every shell-tool call, so `gate`'s cold start must stay small. Avoiding a bundler or a separate `tsc` build removes a build step from the critical path entirely — there is nothing to go stale and nothing to invoke before `gate` runs. The remaining startup cost is Node process start (unavoidable) plus module resolution across `packages/gate/src`, `packages/core/src`, and the `node:*` builtins Node already has loaded. This is the same cost `core`'s own Vitest suite pays per test file today, and is small relative to the hook's 15-second timeout (see Requirement 8.1 and the hook definition below). For non-install commands the gate exits before loading the Core (see `hook-check` behaviour below). No caching of the parsed module graph is attempted; that would be new scope (a persistent gate daemon) not requested by the spec.

**Licensing:** no new dependency beyond `@modelcontextprotocol/sdk` (MIT — already named in `tech.md`), which is added to `docs/third-party.md` as part of the implementation tasks. No bundler, no `tsc`-as-runtime-dependency, nothing else new.

## Command-Line Parser Grammar

`parseCommandLine` treats the input purely as text. It never calls `eval`, `exec`, `child_process`, or a shell; it only tokenizes and pattern-matches strings (Req 1.13).

### Tokenizer

```ebnf
CommandLine     ::= Segment (SegmentSep Segment)*
SegmentSep      ::= "&&" | "||" | ";" | "|" | NEWLINE
Segment         ::= Whitespace* Token (Whitespace+ Token)* Whitespace*
Token           ::= UnquotedRun | SingleQuoted | DoubleQuoted | MixedRun
UnquotedRun     ::= (Char - Whitespace - SegmentSepChar - QuoteChar)+
SingleQuoted    ::= "'" (Char - "'")* "'"
DoubleQuoted    ::= '"' (Char - '"' - "\\")* '"'      (* backslash-escapes inside "" kept literal, not interpreted *)
MixedRun        ::= (UnquotedRun | SingleQuoted | DoubleQuoted)+   (* e.g. foo'bar'"baz" → one token *)
```

- `SegmentSep` splits the line into independently parsed `Segment`s (Req 1.2). Splitting happens only outside quotes: a `;` or `|` inside a quoted token is part of that token's text, not a separator.
- Quote removal: a `SingleQuoted` or `DoubleQuoted` run contributes its inner text with the quote characters stripped (Req 1.12); no escape processing is performed beyond quote stripping — this parser never needs real shell semantics, only enough to recover package names.
- A `Token` that contains `$(`, a backtick, or a bare `$` followed by a name/`{` is flagged **unresolved** and skipped with a Note (Req 1.11), rather than attempting any substitution.

### Segment grammar (per-tool)

```ebnf
Segment         ::= EnvPrefix* ("sudo" Whitespace+)? ToolInvocation
EnvPrefix        ::= Identifier "=" Token Whitespace+              (* e.g. NODE_ENV=production *)
ToolInvocation   ::= PipCommand | UvCommand | NpmCommand | PnpmCommand | YarnCommand | OtherToken
```

`EnvPrefix` (e.g. `NODE_ENV=production npm install left-pad`) and a leading `sudo` are both consumed and discarded before matching the tool name, so `sudo npm install left-pad` and `npm install left-pad` extract the same `Install_Request`. This is a pragmatic widening of Requirement 1's literal "command line contains an Install_Command" so that env-prefixed and sudo-prefixed real-world command lines are still recognised; it adds no new package, flag, or ecosystem, only tolerance in front of the existing Install_Command names. `npx`-style wrapper invocation (e.g. `npx npm install ...`) is **not** special-cased: it is not named anywhere in the `mcp-gate` requirements, and Requirement 11.7 forbids adding scope the requirements do not name, so a bare `npx <pkg>` run (which installs and executes a package, not a project dependency) is left unrecognised — `OtherToken`, zero `Install_Request`s, no Note, matching Req 1.10's "no package named → no Install_Request, no Note" for an unrecognised invocation shape.

```ebnf
PipCommand   ::= "pip" Whitespace+ "install" Whitespace+ PipArgs
UvCommand    ::= "uv" Whitespace+ "add" Whitespace+ PipArgs
PipArgs      ::= (Flag | PipPackageArg | SkippedArg) (Whitespace+ (Flag | PipPackageArg | SkippedArg))*

NpmCommand   ::= "npm" Whitespace+ ("install" | "i") Whitespace+ NpmArgs
PnpmCommand  ::= "pnpm" Whitespace+ "add" Whitespace+ NpmArgs
YarnCommand  ::= "yarn" Whitespace+ "add" Whitespace+ NpmArgs
NpmArgs      ::= (Flag | NpmPackageArg | SkippedArg) (Whitespace+ (Flag | NpmPackageArg | SkippedArg))*
```

### Package-argument grammar per ecosystem

```ebnf
(* pip / uv — Req 1.3, 1.4 *)
PipPackageArg   ::= PypiName Extras? VersionSpec?
PypiName        ::= Letter (Letter | Digit | "." | "_" | "-")* (Letter | Digit)
Extras          ::= "[" ExtraName ("," ExtraName)* "]"
ExtraName       ::= (Letter | Digit | "-" | "_")+
VersionSpec     ::= "==" ExactVersion                 (* → Install_Request WITH version *)
                  | ("~=" | ">=" | "<=" | "!=" | ">" | "<" | "===") VersionText   (* → Install_Request, no version *)

(* npm / pnpm / yarn — Req 1.5, 1.6 *)
NpmPackageArg   ::= (Scope "/")? NpmName ("@" NpmVersionSel)?
Scope           ::= "@" NpmNameChars+
NpmName         ::= NpmNameChars+                       (* lowercase, URL-safe, ≤214 chars total incl. scope *)
NpmNameChars    ::= Letter | Digit | "-" | "_" | "."
NpmVersionSel   ::= ExactSemver                         (* → Install_Request WITH version *)
                   | DistTag | SemverRange              (* "latest", "next", "^4", "~1.2", ">=1 <2", "4.x" → no version *)
```

`ExactVersion` / `ExactSemver` means a literal version string with no range operator, wildcard, or dist-tag — i.e. parseable as one concrete release (Req 1.3, 1.5). Anything else (a range, a comparator, a dist-tag like `@latest`) yields an `Install_Request` with `version` unset (Req 1.4, 1.6), and the gate then checks the package by name only (latest-version lookup) exactly as `core-analysis`'s clients already do for an unpinned entry.

### Skipped arguments (`SkippedArg`) — Req 1.7, 1.8, 1.9, 1.11

```ebnf
Flag         ::= "-" FlagChar+ | "--" FlagWord ("=" Token)?
SkippedArg   ::= FlagWithValue Whitespace+ Token        (* flag + its separate value token, both skipped *)
              | LocalPathArg | FileOrLinkRef | VcsRef | ArchiveFile | UrlArg
              | UnresolvedArg
```

| Rule | Pattern | Note text recorded |
|---|---|---|
| Req 1.7 | Any token starting with `-` is a flag. `-r`, `-c`, `-e`, `--requirement`, `--constraint`, `--index-url`, `--extra-index-url`, `--registry`, `--prefix`, `-C`, `--cwd` additionally consume the next token as their value | none for ordinary flags (silently skipped, per Req 1.7's plain wording); a Note only for the value-taking `-r`/`--requirement` case (Req 1.9 below) |
| Req 1.8 (local path) | token containing `/` or `\` with no ecosystem version-selector shape, or starting with `.`/`~` | `"skipped local path argument: <token>"` |
| Req 1.8 (file/link) | starts with `file:` or `link:` | `"skipped file/link reference: <token>"` |
| Req 1.8 (VCS ref) | starts with `git+`, `git://`, `github:`, `hg+`, `svn+`, `bzr+` | `"skipped VCS reference: <token>"` |
| Req 1.8 (archive) | ends with `.whl`, `.tar.gz`, `.tgz`, `.zip` | `"skipped archive file: <token>"` |
| Req 1.8 (URL) | starts with `http://` or `https://` | `"skipped URL argument: <token>"` |
| Req 1.9 | `-r <file>` / `--requirement <file>` | `"requirement file <file> not inspected; run gate audit <file> to check it"` |
| Req 1.11 | token contains `$(`, a backtick, or `$`+identifier/`{` | `"skipped unresolved argument: <token>"` |

Every `SkippedArg` Note carries the literal argument text (control characters stripped per the escaping rule in "Message Format" below, since the text originates from untrusted command-line content, not registry content — but the same bounded-length, control-char-stripped treatment applies for defence in depth).

### Name validation (Req 2)

```ebnf
PypiValidName   ::= Letter (Letter | Digit | "." | "_" | "-")* (Letter | Digit)     (* PEP 508 §Names; PEP 503 normalises before use *)
NpmValidName    ::= ScopedValidName | UnscopedValidName
UnscopedValidName ::= LowerAlnum (LowerAlnumDashDotUnderscore)*      (* length(name) ≤ 214, no leading "." or "_", URL-safe *)
ScopedValidName   ::= "@" UnscopedValidName "/" UnscopedValidName    (* length(scope "/" name) ≤ 214 *)
```

- A `PypiName` extracted by the parser is normalised per PEP 503 (lowercase, `[-_.]+` → `-`) and then checked against `PypiValidName`; a name that fails is **not** sent to the registry — `validatePypiName` returns `ok: false`, `gate.ts` records a Note with the rejected name as plain text, and Fails Open for that one `Install_Request` (Req 2.1, 2.3).
- An `NpmName` is lower-cased and checked against `NpmValidName` with the 214-character ceiling applied to the full `scope/name` string (Req 2.2).
- A version that parses syntactically inside the command-line grammar but fails ecosystem-exact-version validation (e.g. a `==` pin on a non-PEP 440 string, or an `@`-version that looks semver-shaped but has leading zeros or extra segments) is discarded; the package is still checked by name only, and a Note is recorded (Req 2.4).
- `validate-name.ts` is the single call site that builds the string later interpolated into a registry URL; every name reaching `checkPackage`/`fetchPypiData`/`fetchNpmData` has already passed its ecosystem's `ValidName` grammar, and is percent-encoded again at the URL-building call site inside `packages/core` (which already does this for OSV advisory ids per `core-analysis` Req 10.6) — this satisfies Req 2.5 without `gate` needing to know registry URL shapes itself.

## Data Models

The `mcp-gate` feature introduces no new persistent domain model beyond `core-analysis`'s `Entry`, `State`, `EvidenceItem`, `Successor` and `ScoredPackage` (reused unchanged via the new `checkPackage` export). The data shapes specific to this spec are the request/response and on-disk types below.

```ts
// packages/gate/src/types.ts
export interface InstallRequest {
  ecosystem: 'pypi' | 'npm';
  name: string;
  version?: string;
}

export interface ParseNote { text: string; }

export interface ParsedCommand {
  requests: InstallRequest[];
  notes: ParseNote[];
}

export type Verdict = 'allow' | 'block';

export interface PackageCheck {
  request: InstallRequest;
  state: 'alive' | 'adrift' | 'wreck' | 'unknown' | 'invalid';
  contaminated: boolean;
  ringCount: 0 | 1 | 2 | 3;
  evidence: Array<{ fact: string; source_url: string; observed_at: string }>;
  successor?: { name: string; source_url: string };
  blocked: boolean;
}

export interface GateResult {
  verdict: Verdict;
  checks: PackageCheck[];
  notes: ParseNote[];
  internalError?: string;
}
```

### File cache on-disk record (`~/.cache/necropolis/<sha256-hex(url)>.json`)

```ts
interface CacheRecord {
  url: string;        // original registry URL, kept for diagnostics only
  storedAt: number;   // epoch ms, written by the injected Clock
  ttlMs: number;       // always 24h (CACHE_TTL_MS) today, kept explicit for future flexibility
  body: string;        // raw response text, re-parsed by the Core client that requested it
}
```

### Journal entry fields (in-memory shape before Markdown rendering)

```ts
// What `journal.ts` derives from the verified Stop fields (A6) and from reading files. No program is run.
interface TurnFacts {
  head: { kind: 'branch' | 'commit'; value: string } | null; // from head-reader.ts; null → "unknown"
  files: string[];                                             // bounded-walk.ts, mtime in the window, journal excluded
  specs: string[];                                             // <spec> of each changed .kiro/specs/<spec>/tasks.md
  scanIncomplete: boolean;                                     // a walk limit was reached
}
// Rendered by formatEntry(clock, facts, sessionId, env): string | null
//   timestamp: ISO 8601 from the injected Clock
//   surface:   'kiro-cli' | 'unknown'   (presence of KIRO_SESSION_ID / KIRO_CHAT_LOG_FILE)
//   session:   first 8 characters of session_id, or 'unknown'
//   null when files is empty (no entry, also when scanIncomplete is true)
```

## Verdict Rules and Exit Codes

```ts
// gate.ts — verdict assembly (Req 3)
function isBlocked(check: { state: State | 'invalid'; contaminated: boolean }): boolean {
  if (check.state === 'invalid') return false;      // Req 2.3: invalid name → Fail_Open, never blocks
  if (check.state === 'wreck') return true;          // Req 3.3 — confirmed signal OR presumed-after-48mo, no distinction here
  if (check.contaminated) return true;               // Req 3.4
  return false;                                       // alive / adrift / unknown never block alone
}
```

| Core state | contaminated | Blocked? | Rationale |
|---|---|---|---|
| `alive` | false | no | Req 3.5 |
| `alive` | true | **yes** | Req 3.4 — contamination overlays any state |
| `adrift` | false | no | Req 3.5 — silent but not confirmed/presumed dead |
| `adrift` | true | **yes** | Req 3.4 |
| `wreck` | either | **yes** | Req 3.3 |
| `unknown` | n/a (OSV lookup not meaningful without a resolvable package) | no | Req 4.1 — Fail_Open, "no signal" Note |
| name/version invalid | n/a | no | Req 2.3 — Fail_Open before any registry call |

`GateResult.verdict` is `'block'` iff at least one `PackageCheck.blocked === true` (Req 3.2); otherwise `'allow'` (Req 3.5, 3.8 for the zero-`Install_Request` case — `checks: []`, `verdict: 'allow'`, nothing on stderr).

**Exit codes** (`cli.ts`, Req 5.10, 5.11, 7.4):

| Code | Meaning | When |
|---|---|---|
| `0` | success / `allow` | Verdict `allow` (with or without Notes — Notes go to stderr, exit stays 0) |
| `1` | usage error | `gate check` with a bad ecosystem, `gate audit` with a missing/unreadable/unsupported manifest path (Req 7.4); never used for a package verdict |
| `2` | `block` | Verdict `block` (command-line mode and `hook-check`). Exit 2 is the only code that blocks a Kiro tool call (A4). It is reserved for a genuine `block` verdict; an internal error is `allow` with exit 0 (Req 4.3) |

**Fail-open points** (Req 4):

1. Core state `unknown` (registry 404 or no response) → that package never blocks by itself; Note carries the label "no signal" plus the Core evidence item describing the failure (Req 4.1).
2. A thrown/rejected registry call inside `checkPackage` is already caught inside `core-analysis`'s `lookupRegistry`-style wrapper and converted to state `unknown` with an evidence item — the gate does not need its own second catch for this case, it only forwards the result.
3. Any *other* internal exception inside `runGate` (a parser bug, a cache I/O error not already handled by `file-cache.ts`'s own fallback, etc.) is caught once at the top of `runGate`: verdict forced to `allow`, `internalError` set to `err.message`, a Note printed, exit code 0 (Req 4.3).
4. Fail-open on one package never suppresses a block from another package in the same command line (Req 4.4) — verdict assembly in `isBlocked`/`GateResult.verdict` is per-package-independent; a `Fail_Open` package simply contributes `blocked: false` and does not short-circuit the loop.

## Message Format

### Block message (stderr) — Req 5.1–5.8

Template, one block per `Blocked_Package`, assembled by `renderBlockMessage`:

```
necropolis: blocked <name>[@<version>] — <state-label>

  <fact 1>
    source: <source_url-or-"(link withheld)"> · observed <observed_at>
  <fact 2>
    source: ...
  ...
  [contaminated: <n> advisories (●●○ ring <ringCount>) — <id-1>, <id-2>, ...]
  [successor: <successor.name> — suggested, see <successor.source_url>]

[closing, one line per Blocked_Package that has a successor, in command-line order:]
Install <successor.name> instead.

[for each Blocked_Package without a successor (only these are named):]
Leave "<name>" uninstalled. Tell the user the evidence above and propose
that the user choose an alternative before anything is installed.
```

Owner ruling of 2 December 2026: for two or more blocked packages the header line and body repeat per package, and every Blocked_Package that has a successor prints its own successor line with its source URL (Req 5.2). The closing instruction then holds one sentence "Install <successor> instead." per Blocked_Package that has a successor, in command-line order (Req 5.4). With a single blocked package the message is unchanged: it names exactly one successor and its last sentence is exactly "Install <successor> instead." (A9). When some blocked packages have no successor, the leave-uninstalled sentence (Req 5.5) follows the "Install … instead." sentences and names only those packages. The "Install … instead." sentences come last when every blocked package has a successor.

**State label mapping** (Req 5.1, 5.6; reuses `core-analysis`'s epitaph/label vocabulary, not a new one):

| state | wreckReason | label |
|---|---|---|
| `wreck` | `'deprecated'` | `"wreck — deprecated: <signalDetail>"` |
| `wreck` | `'yanked'` | `"wreck — yanked from orbit: <signalDetail>"` |
| `wreck` | `'inactive'` | `"wreck — registry classified inactive"` |
| `wreck` | `'presumed'` | `"wreck — presumed lost"` |
| `unknown` | — | `"unknown — no signal"` (never appears in a block header since `unknown` never blocks alone, but used in Fail_Open Notes) |

The word "dead" never appears in generated text; `presumed`/age-only cases always render as "presumed lost", matching `product.md`'s core rule.

**Escaping (Req 5.7, reusing `core-analysis`'s `report/markdown.ts` approach but for plain text, not Markdown):**

```ts
// render.ts
const MAX_LINE_LENGTH = 300; // design-chosen bound, Req 5.7

function plainText(text: string): string {
  const noControl = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  return noControl.length > MAX_LINE_LENGTH
    ? noControl.slice(0, MAX_LINE_LENGTH) + '…'
    : noControl;
}
```

Every `fact`, `signalDetail`, successor name, and rejected-name Note is passed through `plainText` before printing (Req 5.7). No Markdown escaping is needed here since the Gate's block message is plain stderr text, not a Markdown document (that is `core-analysis`'s `renderMarkdown`, used only by `gate audit`).

**URL gating (Req 5.8):** `renderBlockMessage` never prints a `source_url` directly from an `EvidenceItem` or `Successor`. Because `core-analysis` Requirement 10.7 already guarantees "the Core SHALL NOT store any Registry-supplied URL in a result ... unless the Safe_URL_Helper has accepted the URL," every `source_url` the Gate receives from Core has already passed `safeRegistryUrl`. The Gate's own `(link withheld)` fallback therefore only fires defensively — e.g. if a future Core change ever returns an empty string — checked with `url.length > 0 ? url : '(link withheld)'`; the design does not re-run `safeRegistryUrl` inside the gate (that would duplicate Core's validation, which the `mcp-gate` introduction explicitly says not to do for scoring, and the same "don't duplicate Core's job" principle applies to URL validation).

### Allow-with-notes message (stderr) — Req 5.11, Req 1.9's Note

```
necropolis: allow — notes:
  - <note 1>
  - <note 2>
```

### `--json` output (stdout) — Req 5.9

```json
{
  "verdict": "block",
  "checks": [
    {
      "ecosystem": "npm", "name": "request", "version": "2.88.0",
      "state": "wreck", "contaminated": false, "ringCount": 0,
      "evidence": [ { "fact": "...", "source_url": "...", "observed_at": "..." } ],
      "successor": { "name": "got", "source_url": "https://www.npmjs.com/package/got" },
      "blocked": true
    }
  ],
  "notes": ["skipped local path argument: ./vendor/pkg"]
}
```

This is the same `GateResult` shape serialised directly — no second schema to maintain.

### Agent-facing instruction text on hook block

The text the agent receives on a blocked install is `renderBlockMessage`'s stderr output, which the hook passes through unchanged (see "Hook Files"). Kiro wraps it with `Tool "execute_bash" was intercepted by PreToolUse hooks before execution.` before it and `The tool was NOT executed.` after it (A4); the gate adds neither line. The message gives the agent the rejected package and version, the evidence with sources, and the closing line of Req 5.4 or 5.5. The successor is a suggestion with a cited source, never an automatic replacement (`product.md`); the agent decides, and the user can overrule it.

## Cache Design

### `FileCache` (`packages/gate/src/file-cache.ts`, Req 6.1–6.3)

Implements Core's `Cache` interface:

```ts
export function makeFileCache(cacheDir = join(homedir(), '.cache', 'necropolis')): Cache {
  return {
    get(url: string): string | undefined { /* ... */ },
    set(url: string, body: string, ttlMs: number): void { /* ... */ },
  };
}
```

- **Key scheme:** each cache entry is one file named `<sha256-hex(url)>.json` under `cacheDir`, containing `{ "url": "<original>", "storedAt": <epoch-ms>, "ttlMs": <number>, "body": "<raw response text>" }`. Hashing the URL (rather than sanitising it into a filename) avoids any path-traversal or filesystem-illegal-character concern from a URL built from a validated-but-attacker-influenced package name.
- **TTL check on `get`:** read the file, parse JSON; if `Date.now() - storedAt > ttlMs` (using the real TTL recorded at write time, i.e. always 24 h per `CACHE_TTL_MS` from `core-analysis`), treat as a miss (return `undefined`) and leave the stale file for the next `set` to overwrite — no separate eviction pass is needed since `core-analysis` only ever calls `cache.set` with the one 24-hour `CACHE_TTL_MS`.
- **Atomic writes:** `set` writes to `<file>.tmp-<random>` with `writeFileSync`/`fs.writeFile` then `renameSync`/`fs.rename` to the final name; `rename` within the same directory is atomic on POSIX filesystems, so a concurrent `gate` process (e.g. two hook invocations racing) never observes a half-written cache file.
- **Corruption handling:** `get` wraps its `readFile`+`JSON.parse` in try/catch; any failure (missing file, invalid JSON, wrong shape) is treated as a cache miss, not an error — the caller falls through to a live fetch. `mkdir(cacheDir, { recursive: true })` failures (e.g. read-only home directory) are caught once at `makeFileCache` construction time; if the directory cannot be created, `makeFileCache` returns a `Cache` whose `get` always returns `undefined` and whose `set` is a no-op, and `node-deps.ts` records a Note (Req 6.3) rather than letting the CLI crash.
- Directory and file permissions: created with the process's default `umask`; no secrets are ever stored (only public registry response bodies), so no special permission hardening is required beyond "don't crash if we can't write."

### Fixture mode (Req 6.5–6.7)

`NECROPOLIS_FIXTURES=1` in the gate's process environment sets `CoreDeps.fixtureMode = true` in `node-deps.ts`; Core's own `audit`/`checkPackage` swap in `makeFixtureFetch(deps.fixtureLoader)` when `fixtureMode` is true (see `core-analysis` design, "Fixture-mode adapter"), so the gate does not implement its own fixture dispatch. It forwards the flag and supplies `deps.fixtureLoader`, a small `node:fs` loader in `node-deps.ts` (core has no default loader because it must also run in a browser bundle; see orbit-scene task 4.1). When `fixtureMode` is true, `node-deps.ts` also skips constructing the `FileCache` entirely (Req 6.5's "SHALL NOT read or write the File_Cache"): `node-deps.ts` passes a no-op `Cache` (`get` always `undefined`, `set` always no-op) rather than `makeFileCache()`, since fixture responses are already instantaneous and deterministic and must not be commingled with live-mode cache files.

**Missing fixture (the `undici` case, Req 6.6, 6.7):** `fixtures/npm/` currently has no `undici-latest.json` / `undici-full.json`. `makeFixtureFetch()` throws `FixtureNotFoundError` naming the URL when no fixture file exists for a requested URL (see `core-analysis`'s `sources/fixture-fetch.ts`). `checkPackage`/`runGate` catches that specific error the same way it catches any other registry failure — converts it to Core state `unknown` with an evidence item whose `fact` is the `FixtureNotFoundError` message (which names the missing URL) — and the Gate then Fails Open with a Note that names the missing URL (Req 6.6). Requirement 6.7 ("the fixture suite SHALL contain recorded responses for the npm package `undici`, so that the demo case `npm install undici` returns `allow` offline") is satisfied by **adding the two missing fixture files** (`fixtures/npm/undici-latest.json`, `fixtures/npm/undici-full.json`), captured the same way the other 16 npm packages were, via `scripts/capture-fixtures.ts`'s existing `NPM_TARGETS` list — this is a fixtures-directory change, not a gate code change, and is called out explicitly as an implementation task rather than left implicit.

## Hook Files

### Hook contract: verified and unverified

An external probe on 2 December 2026 (kiro-cli 3.8.1, v3 engine, Linux) answered the contract questions that `requirements.md` calls A1–A9. The design relies on the verified items and on nothing else. Kiro's published hook documentation was used only as a pointer; where the probe disagrees with it, the probe wins.

| ID | Status | Fact the design relies on |
|---|---|---|
| A1 | Verified | Hook file `.kiro/hooks/<id>.json` with `version: "v1"` and `hooks[]` entries holding `name`, `description`, `trigger`, `matcher`, `action` and `timeout`. The command runs with the workspace root as working directory, so `node packages/gate/bin/gate.js hook-check` resolves. |
| A2 | Verified | Stdin carries one JSON object: `session_id`, `hook_event_name` (`"PreToolUse"`), `cwd`, `tool_name` (`"execute_bash"`), `tool_input.command` and `tool_input.cwd`. `tool_input.cwd` may be `null`; the gate then uses the top-level `cwd`. The environment carries `KIRO_SESSION_ID` and `KIRO_CHAT_LOG_FILE`; no tool data travels in argv or environment. The hook fires for every shell call, not only installs. |
| A3 | Verified (CLI) | The matcher `shell` matches the shell tool `execute_bash`. |
| A4 | Verified (CLI) | Only exit code 2 blocks the tool call. Exit code 1 does not block: the command still runs and the agent sees no hook message. This contradicts the Kiro documentation for kiro-cli 3.8.1. Exit 0 allows. On exit 2 the agent receives the hook's stderr verbatim, wrapped by Kiro in the lines `Tool "execute_bash" was intercepted by PreToolUse hooks before execution.` and `The tool was NOT executed.` |
| A5 | **Not verified** | Behaviour in the Kiro IDE. The manual checklist in task 6.3 checks it. |
| A6 | **Verified** (`Stop` command hook, kiro-cli 3.8.1); Kiro IDE and `agent`-type hooks **not verified** | Recorded event `fixtures/hooks/stop-event.json` (2 December 2026, one prompt, one turn, hook fired once): stdin carries only `session_id`, `hook_event_name` (`"Stop"`) and `cwd`. No prompt, tool list, summary or surface field. `KIRO_SESSION_ID` and `KIRO_CHAT_LOG_FILE` were seen in the `PreToolUse` hook environment (A2); their presence for `Stop` is not verified. |
| A7 | Verified | Hooks load only in the v3 engine. Scripted sessions need `--v3` and `--trust-workspace`; on the v2 engine the hook is silently skipped and the install runs. `--trust-all-tools` does not bypass the hook. |
| A8 | Verified | The agent may call an absolute path (`/path/to/bin/npm install undici`) and may chain commands (`a && b`). The parser reads the whole string and anchors nothing at its start. |
| A9 | Verified | The wording of stderr steers the agent's next step. A message that names exactly one successor and ends with "Install <successor> instead." led the agent to install that successor; a message that mentioned an alternative such as built-in `fetch` led it to install nothing. |

### `hook-check` behaviour

`node packages/gate/bin/gate.js hook-check` reads stdin once and decides in this order:

1. Parse stdin as JSON. On a parse failure, a missing `tool_input.command`, or a non-string command, exit 0 with a Note on stderr (Req 8.7).
2. Take the command line from `tool_input.command`. Take the working directory from `tool_input.cwd`, or from the top-level `cwd` when that value is `null` or absent. The working directory is not used for lookups today; it is read so that later manifest-relative notes need no contract change.
3. Run `parseCommandLine` on the whole string. When it returns no `Install_Request` and no Note, exit 0 at once. The Core, the file cache and the network are loaded only after this point (dynamic `import()` of `gate.ts`), because the hook fires for every shell call and `ls` must not pay for the engine.
4. Otherwise call `runGate`. Verdict `block`: write `renderBlockMessage` to stderr and exit 2. Verdict `allow`: write any Notes to stderr and exit 0.
5. Any exception, including a failure while loading modules, is caught at the top level: print a Note and exit 0. `hook-check` never exits 1, because exit 1 does not block and would hide the failure from the agent while looking like a decision.

The command line arrives only on stdin and is treated as text. It is never placed in argv, in the environment or in a shell string (Req 8.2). `NECROPOLIS_FIXTURES` needs no hook-file plumbing: a command hook inherits the environment of the Kiro process, so setting `NECROPOLIS_FIXTURES=1` there reaches the gate (Req 8.8).

### `.kiro/hooks/deps-gate.json`

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "deps-gate",
      "description": "Blocks installs of dead or contaminated packages and names a successor",
      "trigger": "PreToolUse",
      "matcher": "shell",
      "action": {
        "type": "command",
        "command": "node packages/gate/bin/gate.js hook-check"
      },
      "timeout": 15
    }
  ]
}
```

- The relative command path works because the command runs with the workspace root as working directory (A1).
- `timeout: 15` sits above the 10-second per-request Core timeout (`AbortSignal.timeout(10_000)` in `core-analysis`) plus process start. A slow registry therefore cannot stall the agent for the 60-second default.
- Fail_Open (Req 8.5): if Node or the gate cannot start, the process exits non-zero with a code other than 2, and A4 shows that such an exit does not block. The design does not rely on any documented behaviour for this case. What a hook timeout does to the call is not verified (Risk 2).
- Exit codes of `hook-check`: 0 allow, 2 block. It never uses 1.
- The block message is written for the agent (A9). With one blocked package that has a successor, it names exactly one successor and ends with "Install <successor> instead."; with several blocked packages it lists every one with its successor and ends with one such sentence per successor (Req 5.4, owner ruling of 2 December 2026). When none has one, it ends with the leave-uninstalled sentence (Req 5.5). See "Message Format".
- The probe observed that an agent which reads the hook script first may skip the blocked attempt and install the successor directly. That outcome is acceptable and needs no design change; the demo script records more than one take.

### `.kiro/hooks/report-on-stop.json`

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "report-on-stop",
      "description": "Appends one entry per agent turn to docs/kiro-journal.md",
      "trigger": "Stop",
      "action": {
        "type": "command",
        "command": "node packages/gate/bin/gate.js journal-entry"
      },
      "timeout": 10
    }
  ]
}
```

- The file format is the one verified in A1, and the `Stop` command hook was verified on kiro-cli 3.8.1 with a recorded event (A6): stdin carries `session_id`, `hook_event_name` and `cwd` only, and it fired once for the one recorded turn. The Kiro IDE and `agent`-type hooks are not verified.
- `journal-entry` is a subcommand of the same `gate` CLI, so there is one bin. It exits 0 in all cases: this hook has nothing to block, and an exit code other than 2 must not be read as a decision.

#### No program execution (Req 9.11)

A repository can carry configuration that makes git run a program: `core.fsmonitor`, clean, smudge and process filters, `diff.<name>.textconv`, `core.sshCommand`, `core.hooksPath`, submodule and worktree configuration. The design therefore removes git from both hooks. It does not harden git; it does not start it.

- **(a) No child process anywhere in the gate and MCP sources (9.11.1).** No non-test file under `packages/gate/src` or `packages/mcp/src` imports, requires or dynamically imports `child_process` or `node:child_process`. This covers the `deps-gate` path as well: `hook-check` reads stdin, parses text, and calls the Core over `fetch`, which spawns nothing. The earlier `git.ts` helper (with its hardening arguments, environment builder and config check) does not exist and is not planned. If another feature needed a child process it would be out of scope of this spec.
- **(b) Trusted root and event `cwd` (9.11.2).** The trusted root is `realpath(process.cwd())`, the directory the hook process runs in (the workspace root, A1). The `cwd` of the `Stop` event is only compared with it: `realpath(cwd)` must equal the root or lie inside it (`path.relative(root, candidate)` neither starts with `..` nor is absolute). It is never used to read a file or list a directory. A missing or non-string `cwd` means the trusted root. An unresolvable, NUL-containing or outside `cwd` means nothing is appended, a one-line note goes to stderr, and the exit code is 0.
- **(c) Branch or commit from `.git/HEAD` (9.11.3).** `head-reader.ts` exports `readHead(root): { kind: 'branch' | 'commit'; value: string } | null`. Rules:
  - It looks at `<root>/.git` only and never searches parent directories.
  - It calls `lstat` on `.git`. A symlink, or anything that is neither a directory nor a regular file, gives `null` (`unknown`).
  - For a directory it opens `<root>/.git/HEAD` with `O_RDONLY | O_NOFOLLOW` after an `lstat` that must report a regular file, and reads at most 256 bytes. A symlinked `HEAD` gives `null`.
  - For a `.git` file it reads at most 256 bytes and takes the first line. The line must match `^gitdir: (.+)$`. The path must be relative, contain no NUL, no `..` segment and no absolute prefix; `realpath` of `<root>/<path>` must lie inside `realpath(root)`; and `<that>/HEAD` must be a regular file by `lstat` (not a symlink). Otherwise `null`. It then reads `HEAD` as above.
  - Only the first line of the bytes read is used. A line with no newline within the 256 bytes, or a line containing a control character, gives `null`.
  - Patterns: `^ref: refs/heads/(?<name>[A-Za-z0-9._/-]{1,100})$` is a branch, accepted only when no `/`-separated segment of the name is `..`. `^[0-9a-f]{40}$` or `^[0-9a-f]{64}$` is a detached commit. Any other content gives `null`.
  - Every error (missing, unreadable, `EACCES`, `ELOOP`) gives `null`. The function never throws and starts no program.
- **(d) Changed files from a bounded walk (9.11.4 to 9.11.6).** `bounded-walk.ts` exports `walkChanged(root, sinceMs, opts): { files: string[]; incomplete: boolean }`.
  - Window start `sinceMs`: `journal.ts` reads the tail of `docs/kiro-journal.md` (at most 64 KiB) and takes the last line that matches `^## (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)(?: |$)`, where `new Date(match).toISOString() === match` (strict round trip) and the time is not later than the injected clock. With no such line, `sinceMs` is the injected clock minus a fixed look-back of 2 hours (`LOOKBACK_MS = 7_200_000`). A file whose modification time is strictly newer than `sinceMs` is changed.
  - Traversal: iterative breadth-first over `fs.readdirSync(dir, { withFileTypes: true })`. Entries that are symbolic links (by `Dirent.isSymbolicLink()`) are skipped without being listed, read or `stat`-ed, so a symlink loop and a link pointing outside the root are never entered. Only `isDirectory()` and `isFile()` entries are used. Modification time comes from `lstat` of a regular file. File content is never read.
  - Limits (constants in one place): depth 8, 2000 directories visited, 20000 files visited, 5000 ms wall clock measured with the injected clock between directories and every 256 files. Skipped directories by name at any depth: `.git`, `node_modules`, `dist`, `coverage`, `.cache`. The Journal file (`docs/kiro-journal.md`, compared by its resolved path) is excluded.
  - When a limit is reached the walk stops, keeps what it found, and returns `incomplete: true`. `journal.ts` then adds the line `File list incomplete: scan limit reached.` to the entry. A directory that cannot be read is skipped; it does not set `incomplete`.
  - Output: paths relative to the root with `/` separators, sorted by modification time (newest first) then by name, at most 20 names of at most 120 characters each with `(+N more)` for the rest. Control characters are stripped and longer names are cut at the cap.
- **(e) Task progress (9.11.7).** The entry lists the specs whose `.kiro/specs/<spec>/tasks.md` is among the changed files: the `<spec>` segment, at most 10 names of at most 80 characters each, control characters stripped. The earlier "completed task titles" line is dropped. The reason is that completed tasks can only be told apart from open ones by comparing the file with an earlier version. The only earlier version a program-free hook can reach is one stored by git, and reading git objects needs git or a re-implementation of its object format, both outside this design. A checkbox count alone cannot show which task completed in this turn. The entry therefore says only that a task file changed.
- **(f) No-op turns (9.6, 9.11.8).** When the walk finds no changed file (apart from the Journal), nothing is appended and the Journal is not created, also when a limit was reached. A missing or unreadable `.git/HEAD` does not suppress an entry: the branch or commit is written as `unknown` (9.6).
- **(g) Always exit 0, within budget (9.9).** `journal-entry` wraps its whole body in one try/catch and exits 0 on any error, including malformed stdin and a failed append. The walk budget of 5 s sits under the 10-second hook timeout. The reading of stdin, the HEAD read and the journal tail read are each a few hundred bytes to 64 KiB.
- **(h) Residual risk.** Reading names and modification times from a hostile repository cannot run anything. The remaining exposure is resource use, which the limits cap, and file names containing control characters or terminal escapes, which are stripped. `.git/HEAD` content is validated against the patterns of (c) before it is written. The hook trusts that `docs/kiro-journal.md` is a regular file under the workspace.

### Fallback_Hook (not created now)

No `deps-gate-agent.json` file exists in this design's deliverables. Requirement 8.12 creates it only after the IDE check (A5) in task 6.3 has run and the `command` hook has failed there, and then only for the failing surface. Its shape, if needed, is an `agent`-type action whose static prompt tells the agent to run `node packages/gate/bin/gate.js` on an install command before running it, to stop on exit code 2, to tell the user the evidence, and to propose the successor. The trigger for an `agent`-type hook is itself unverified (A6), so the task that creates it chooses and verifies the trigger first. `docs/architecture.md` then states that enforcement on that surface depends on the agent following the prompt and is not a hard block (Req 8.13). On kiro-cli 3.8.1 the `command` hook is a hard block and needs no fallback.


## Journal Entry Format

`docs/kiro-journal.md`, append-only (Req 9.4). If the file does not exist and an entry is due, `node packages/gate/bin/gate.js journal-entry` creates it with a title line first (Req 9.5):

```markdown
# Kiro Journal

```

Then every entry, oldest first, is appended as:

```markdown
## 2026-12-02T14:03:11.000Z — kiro-cli

- **Session:** a1b2c3d4
- **Branch or commit:** `main`
- **Spec task files changed:** `mcp-gate`
- **Files changed in this session window:** `packages/gate/src/journal.ts`, `docs/architecture.md`
```

The `Stop` event holds no prompt, summary or follow-up (A6), so the entry has no Prompt, Did or Follow-up line. The prompt is omitted, not written as "unknown", because it can never be known. The entry states only what the hook can observe by reading files.

- **Date/time:** `new Date().toISOString()` via the injected clock.
- **Surface:** `kiro-cli` when `KIRO_SESSION_ID` or `KIRO_CHAT_LOG_FILE` is set in the hook environment, otherwise `unknown`. Only presence is read, never the value. Presence for `Stop` is not verified, and the Kiro IDE may set the same variables, so the value is a best effort and the `Stop` event itself is verified on kiro-cli only.
- **Session:** the first 8 characters of `session_id` when it consists only of letters, digits, `_` and `-` (`^[A-Za-z0-9_-]{1,128}$`), otherwise `unknown`.
- **Branch or commit:** from `readHead` (see "No program execution" (c)); `unknown` when it returns `null`.
- **Spec task files changed:** see (e); `unknown` is not written here, the line is left out when no `tasks.md` changed.
- **Files changed:** from `walkChanged` (see (d)). Names only. The Journal itself is excluded, so the hook does not trigger itself. At most 20 names of at most 120 characters, then `(+N more)`. Control characters are stripped. Followed by `File list incomplete: scan limit reached.` when a limit was hit.
- **Idle turns:** when no file (apart from the Journal) changed in the window, no entry is appended and the Journal is not created. The same holds when the event `cwd` is not accepted. The command still exits 0.
- **Known limitation:** the files are selected by modification time since the previous Journal entry (or the 2-hour look-back for the first entry), not by comparison with a commit or with the state at the start of the turn. A file that another process or the user changed in the window appears in the entry even if the agent did not touch it. A change made before the previous entry does not appear. A turn that edits a file but ends with an older modification time (for example a restored timestamp) is missed. The entry labels the list "in this session window" for this reason (Req 9.10).
- **Secrets:** `journal-entry` never writes the raw stdin JSON or any environment value. It writes only the derived fields above, all sanitised.
- **Append-only:** implemented as `fs.appendFile`; the file is read only for its tail (window start) and to decide whether a blank line must precede the entry. Earlier entries cannot be altered by this code path (Req 9.4).
- **Once per turn (Req 9.8):** `Stop` fired once for the one turn of the recorded session; the hook appends at most one entry per event.

## MCP Server

### Tool schemas

```ts
// tools/check-package.ts
export const checkPackageInputSchema = {
  type: 'object',
  required: ['ecosystem', 'name'],
  additionalProperties: false,
  properties: {
    ecosystem: { enum: ['pypi', 'npm'] },
    name: { type: 'string', minLength: 1, maxLength: 214 },
    version: { type: 'string' },
  },
} as const;

export const checkPackageOutputSchema = {
  type: 'object',
  required: ['state', 'contaminated', 'ringCount', 'evidence'],
  additionalProperties: false,
  properties: {
    state: { enum: ['alive', 'adrift', 'wreck', 'unknown'] },
    contaminated: { type: 'boolean' },
    ringCount: { enum: [0, 1, 2, 3] },
    evidence: {
      type: 'array',
      items: {
        type: 'object',
        required: ['fact', 'source_url', 'observed_at'],
        properties: {
          fact: { type: 'string' },
          source_url: { type: 'string', format: 'uri' },
          observed_at: { type: 'string', format: 'date-time' },
        },
      },
    },
    successor: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        source_url: { type: 'string', format: 'uri' },
      },
    },
  },
} as const;
```

```ts
// tools/audit-manifest.ts
export const auditManifestInputSchema = {
  type: 'object',
  required: ['kind'],
  additionalProperties: false,
  properties: {
    kind: { enum: ['requirements.txt', 'package.json'] },
    content: { type: 'string' },
    path: { type: 'string' },
  },
  // exactly one of content/path is required — enforced in the handler, not expressible in plain JSON Schema draft-07 without oneOf; oneOf is used:
  oneOf: [ { required: ['content'] }, { required: ['path'] } ],
} as const;

export const auditManifestOutputSchema = {
  type: 'object',
  required: ['result', 'markdown'],
  additionalProperties: false,
  properties: {
    result: { $ref: '@necropolis/core/audit-schema.json' }, // reuses core-analysis's existing AuditResult JSON schema verbatim
    markdown: { type: 'string' },
  },
} as const;
```

`result` reuses the exact `AuditResult` JSON Schema already defined and shipped by `core-analysis` (`packages/core/src/audit-schema.json`) rather than redefining it — the MCP server adds no new result shape, only a wrapper with `markdown` alongside it.

### Registration and error handling

```ts
// server.ts
const server = new McpServer({ name: 'necropolis-mcp', version: '0.0.1' });
server.registerTool('check_package', { inputSchema: checkPackageInputSchema, outputSchema: checkPackageOutputSchema }, handleCheckPackage);
server.registerTool('audit_manifest', { inputSchema: auditManifestInputSchema, outputSchema: auditManifestOutputSchema }, handleAuditManifest);
await server.connect(new StdioServerTransport());
```

- Every `console.log`/debug output goes to `process.stderr` only; stdout is reserved exclusively for the JSON-RPC stdio transport, since the SDK's `StdioServerTransport` uses stdout as the wire protocol and any stray stdout write corrupts the stream (Req: "stdio logging to stderr only").
- `handleCheckPackage`/`handleAuditManifest` wrap their body in try/catch; on a validation failure (bad ecosystem, unreadable `path`, invalid JSON schema) they return the SDK's tool-error result shape (`isError: true` with a plain-text content block) rather than throwing, so the server process itself never exits (Req 10.6).
- `.kiro/settings/mcp.json`:

```json
{
  "mcpServers": {
    "necropolis-mcp": {
      "command": "node",
      "args": ["packages/mcp/bin/necropolis-mcp.js"]
    }
  }
}
```

Workspace bins are not on `PATH`, so the entry runs the bin shim through `node`. The file is created by `kiro-cli mcp add --scope workspace`.

No secrets, tokens, or credentials — the server needs none, since PyPI, npm and OSV.dev are all unauthenticated public APIs (`tech.md`). `NECROPOLIS_FIXTURES` is read from the ambient environment the MCP client launches the server with, not stored in this file.

- **Droppable:** removing `packages/mcp` entirely and the `necropolis-mcp` entry from `.kiro/settings/mcp.json` leaves `packages/gate`, `deps-gate.json` and `report-on-stop.json` untouched — neither hook nor the `gate` CLI imports anything from `packages/mcp`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Command-line parsing is exact (completeness and soundness)

*For any* command line generated from a list of valid pip, uv, npm, pnpm, or yarn install invocations (with valid packages, optional flags, and optional extra chained segments joined by `&&`, `||`, `;`, `|` or newline), `parseCommandLine` SHALL return exactly the set of packages named by Install_Commands in that line — no omission, no addition — regardless of the flags, quoting, or chaining used to build it.

**Validates: Requirements 1.15**

### Property 2: No Install_Command yields no Install_Request

*For any* generated command line built with no `pip install`, `uv add`, `npm install`/`i`, `pnpm add`, or `yarn add` invocation anywhere in it, `parseCommandLine` SHALL return zero `Install_Request`s.

**Validates: Requirements 1.16**

### Property 3: Parser never throws

*For any* string input, including binary-looking, malformed-quote, or arbitrarily nested substitution text, `parseCommandLine` SHALL return a `ParsedCommand` without throwing an exception.

**Validates: Requirements 1.14**

### Property 4: The parser never causes execution

*For any* string input, including one containing `$(...)`, backticks, pipe characters, or shell metacharacters, running `parseCommandLine` SHALL produce no observable side effect (no process spawned, no file read or written, no environment variable read) — it is a pure string-to-data function.

**Validates: Requirements 1.13**

### Property 5: Validated names only reach a request

*For any* extracted name string, `runGate` SHALL issue a registry lookup for that name only when the corresponding ecosystem validator (`validatePypiName` / `validateNpmName`) returns `ok: true`; for any name the validator rejects, no fetch is attempted for that `Install_Request` and the result is Fail_Open.

**Validates: Requirements 2.3, 2.5**

### Property 6: Verdict is a deterministic function of state and contamination

*For any* list of `PackageCheck` state/contaminated pairs (with `state` drawn from `alive | adrift | wreck | unknown | invalid`), `GateResult.verdict` SHALL be `'block'` if and only if at least one pair has `state === 'wreck'` or `contaminated === true`, and SHALL be `'allow'` otherwise — independent of ordering of the list and independent of any other pair's value (fail-open-does-not-suppress-block / block-independent-of-order property, combining the former separate "fail-open never suppresses a block" and "verdict is order-independent" ideas into one comprehensive property).

**Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.8, 4.4**

### Property 7: Core state `unknown` or an internal error never blocks alone

*For any* single package whose Core lookup returns state `unknown`, or any run of `runGate` that encounters an internal exception, the resulting verdict for that package/run SHALL be `allow`, with a Note recorded.

**Validates: Requirements 4.1, 4.2, 4.3**

### Property 8: Cache round-trip within TTL

*For any* URL and response body, writing the pair to `FileCache` and immediately reading it back SHALL return the same body text, and SHALL continue to do so for any simulated clock time strictly less than 24 hours after the write, and SHALL return a miss (`undefined`) for any simulated clock time at or beyond 24 hours after the write.

**Validates: Requirements 6.1, 6.2**

### Property 9: Output never contains an unvalidated URL or an unescaped control character

*For any* `GateResult` whose evidence/successor URLs include at least one value that is not an accepted `https:`/`http:` canonical URL, `renderBlockMessage` and `renderJson` SHALL either omit that URL or replace it with the literal text `(link withheld)`, and for any registry-supplied text containing control characters, the rendered message SHALL contain no control character and SHALL be truncated at the configured maximum line length.

**Validates: Requirements 5.7, 5.8**

### Redundancy Review

- A property stating "the parser is sound" (never invents a package) and a separate property stating "the parser is complete" (never misses a package) are combined into **Property 1**, since both halves are verified by the same generator-and-check shape (generate known packages, assert the returned set equals them exactly) and splitting them would duplicate the test harness for no additional coverage.
- An early draft considered a standalone "block implies wreck-or-contaminated" property and a separate "allow implies neither" property; these are the two directions of the same biconditional and are combined into Property 6.
- "Fail-open never suppresses a block from another package" and "verdict does not depend on list order" were drafted separately but are both instances of "the verdict is a pure, order-independent fold over per-package booleans" — combined into **Property 6** rather than kept as Property 6 and a Property 10.
- Requirements 2.1/2.2 (the `PypiValidName`/`NpmValidName` grammars themselves) are better covered by acceptance-style unit tests with concrete valid/invalid name examples per ecosystem (edge cases: leading dot, 215-char name, uppercase scope) than by a standalone property, since the grammars are finite, well-known specs rather than a behavior that varies meaningfully with unbounded input shape; Property 5 covers the *behavioral* consequence (invalid names never reach a request), which is the testable property, while the grammar correctness itself is exercised by the unit test table in Testing Strategy.
- Requirement 5.6 ("dead" only on explicit signal) is an example/lookup-table property (one epitaph-style template per `wreckReason`), already fully covered by `core-analysis`'s own epitaph correctness properties; `mcp-gate` only forwards Core's `wreckReason`/label into its own template table, so this is unit-tested here (one example per row of the state-label table) rather than re-proven as a PBT property.
- Journal formatting (Requirement 9) and MCP schema conformance are UI/IO-shaped (fixed template, fixed JSON Schema) with no "for all inputs" structure beyond what's already covered by Property 9's escaping property — handled by example-based tests (plus one small fast-check check that file names never leave a control character or exceed the caps), not additional PBT properties.

## Error Handling

| Failure | Boundary | Outcome |
|---|---|---|
| Unrecognised command-line shape (no Install_Command) | `parseCommandLine` | Empty `requests`, empty `notes` (Req 1.10) |
| Flag/path/URL/VCS/archive/unresolved argument | `parseCommandLine` | Argument skipped, `Note` recorded with reason (Req 1.8, 1.9, 1.11); ordinary flags skipped silently (Req 1.7) |
| Invalid package name for its ecosystem | `validate-name.ts` → `gate.ts` | No registry request; Note with rejected name; Fail_Open for that request (Req 2.3) |
| Invalid exact version for its ecosystem | `validate-name.ts` | Version discarded, name-only lookup, Note (Req 2.4) |
| Registry 404 / timeout / malformed response for one package | Forwarded from `core`'s `checkPackage` (already handled inside `core-analysis`) | State `unknown`; Fail_Open for that package; other packages unaffected (Req 4.1, 4.2) |
| `FileCache` directory cannot be created/read/written | `file-cache.ts` constructor / `get`/`set` try-catch | No-op cache behaviour, one Note, no crash (Req 6.3) |
| Fixture mode: no fixture for a requested URL | `FixtureNotFoundError` surfaces through `checkPackage`, caught the same as any registry failure | State `unknown`, Fail_Open, Note names the missing URL (Req 6.6) |
| Any other internal exception inside `runGate` | top-level try/catch in `runGate` | `verdict: 'allow'`, `internalError` set, Note printed, exit 0 (Req 4.3) |
| `gate check` with unsupported ecosystem / `gate audit` with bad manifest path | `cli.ts` argument validation | Usage message on stderr, exit 1 (Req 7.4) |
| `gate audit` manifest with over 150 packages | Forwarded from `core`'s `audit()` warning | Printed as part of the Markdown report, unchanged from `core-analysis` (Req 7.5) |
| MCP tool called with invalid input or unreadable `path` | `errors.ts` in each tool handler | Tool error result (`isError: true`, plain-text message); server process keeps running (Req 10.6) |
| Hook process itself is killed by the hook timeout | Outside the gate process's control | **Known gap** — documented in Risks below, not claimed as handled |

## Testing Strategy

**Framework:** Vitest + fast-check, identical toolchain to `core-analysis` (`tech.md`). Tests sit next to code as `*.test.ts` in both `packages/gate` and `packages/mcp` (`structure.md`). No test issues a real network request; any fixture-mode test that would need a URL with no fixture file fails with `FixtureNotFoundError` naming that URL (same guarantee `core-analysis` already provides and that this spec's Requirement 6.8 restates for the Gate).

### Property-based tests (fast-check, ≥100 iterations each)

| Property | Generator sketch | File |
|---|---|---|
| 1. Parsing exactness | `fc.array` of records `{ tool: 'pip'|'uv'|'npm'|'pnpm'|'yarn', packages: fc.array(validPackageArb), flags: fc.array(flagArb), joiner: fc.constantFrom('&&','||',';','|','\n') }`, rendered to text, then parsed | `parse-command.test.ts` |
| 2. No-Install_Command → empty | `fc.array(fc.oneof(nonInstallWordArb, flagArb))` joined into a line with no recognised tool+subcommand pair | `parse-command.test.ts` |
| 3. Parser never throws | `fc.string()` plus a dedicated "hostile" generator mixing quotes, `$(`, backticks, NUL bytes | `parse-command.test.ts` |
| 4. No execution side effect | Same hostile generator, asserting no spy on `child_process`/`fs` fires (spies installed, parser called, spies asserted un-called) | `parse-command.test.ts` |
| 5. Validated names only | `fc.array(fc.oneof(validNameArb, invalidNameArb))`, asserting the mock fetch is called only for names where the validator returned `ok: true` | `gate.test.ts` (fetch mocked) |
| 6. Verdict determinism | `fc.array(fc.record({ state: fc.constantFrom('alive','adrift','wreck','unknown','invalid'), contaminated: fc.boolean() }))`, all permutations via `fc.shuffledSubarray`-style shuffling | `gate.test.ts` |
| 7. Unknown/internal-error fail-open | `fc.constantFrom('unknown')` state plus a fault-injection generator that throws at a random point inside a stubbed Core call | `gate.test.ts` |
| 8. Cache TTL round-trip | `fc.string()` url/body pairs plus `fc.integer()` offsets around the 24h boundary, using an injected fake clock | `file-cache.test.ts` |
| 9. Output escaping | `fc.string()` injected into evidence `fact`/`source_url` fields, including control characters and non-http(s) URLs | `render.test.ts` |

Tag format, e.g.:
```ts
// Feature: mcp-gate, Property 1: Command-line parsing is exact (completeness and soundness)
```

### Unit / example tests

- `parse-command.test.ts`: one example per Install_Command shape in the grammar (`pip install flask==2.3.3`, `uv add 'requests[socks]>=2'`, `npm install left-pad@1.3.0`, `pnpm add @scope/pkg@^2`, `yarn add express`), each of the skip categories (flag, local path, `file:`, VCS ref, archive, URL, `$(...)`, backtick), `sudo`/env-prefix tolerance, and the zero-package case.
- `validate-name.test.ts`: PEP 503/508 edge cases (leading dot rejected, dots/underscores/dashes collapsed, uppercase accepted then normalised) and npm edge cases (214-char boundary, scoped name, uppercase rejected).
- `gate.test.ts`: one example per row of the state/contamination → block table; the `request`/`nose` demo block case and the `undici` demo allow case from Req 8.9–8.10, run against fixtures.
- `render.test.ts`: one example per state-label row; the "dead" word never appears anywhere in generated output across all example cases (a grep-style assertion over all rendered fixtures).
- `file-cache.test.ts`: corrupt-file-is-a-miss, unwritable-directory-falls-back-to-no-op, atomic-write-survives-a-simulated-crash-mid-write (write partial `.tmp` file, assert `get` still returns the previous valid entry, not the partial one).
- `fixture-fetch` reuse: `gate`/`mcp` tests reuse `core-analysis`'s existing fixture files directly (no duplicate fixture set) by injecting `fixtureMode: true` the same way `audit.fixture.test.ts` does.
- `journal.test.ts`: runs in a temporary directory built with plain `fs` writes only (no `git` executable is needed or started), with the process working directory pointed at it and a fake clock. Covers: idle turn appends nothing and creates no file, changed files listed, count and length caps, control characters stripped, the Journal excluded, window start from the last journal heading (and from the 2-hour look-back when none parses, when a heading is malformed, or when it is later than the clock), spec task files listed (cap of 10, name cap of 80) and no completed-task titles, append-only (earlier bytes unchanged), missing or malformed `session_id`, `cwd` and `.git/HEAD` fall back to `unknown`, `cwd` outside the trusted root appends nothing, `fixtures/hooks/stop-event.json` as input, no env value and no raw event in the output, malformed stdin and a failing append both exit 0.
- `head-reader.test.ts`: branch, detached 40- and 64-hex commit, and hostile input giving `null`: control characters, a line over 256 bytes, an uppercase hex id, a 41-character id, a branch with `..` segments or with characters outside `[A-Za-z0-9._/-]`, a branch over 100 characters, `gitdir:` with an absolute path, with `..`, with a path that resolves outside the root through a symlink, a `.git` that is a symlink, a `HEAD` that is a symlink, and a `gitdir:` target whose `HEAD` is a symlink; plus the valid `gitdir: .git-worktree` relative case.
- `bounded-walk.test.ts`: depth limit (a file at depth 9 is not found, `incomplete` true), directory-count limit (2000), file-count limit (20000, using a stubbed `readdirSync` to avoid creating that many files), the 5-second budget with a fake clock, a symlink loop (not entered, terminates), a symlink to a directory outside the root (not listed), a symlink to a file (not reported), the skipped directories at several depths, the exclusion of the Journal, the mtime boundary (equal to the window start is not newer), and that no file content is read (a spy on `readFile*` and `open` records zero calls).
- **No-execution tests (Req 9.11.9, 9.11.10):**
  - Three temporary repositories are written by hand with `fs` calls: one with `core.fsmonitor` in `.git/config` pointing at a script that would create a marker file, one with a clean filter in `.git/config` plus a `.gitattributes` that applies it and a filter script that would create a marker, and one with `extensions.worktreeConfig=true` and a `config.worktree` that sets a command-bearing key whose command would create a marker. Each contains a changed file. For each, the test runs `journal-entry` in-process (`hook-check` is run the same way for an install and a non-install command) and asserts: an entry is produced, the marker file does not exist, and a spy that wraps every export of `node:child_process` (`spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync`, `fork`), installed with `vi.mock` before the modules load, recorded zero calls.
  - A static test lists every non-test `*.ts` and `*.js` file under `packages/gate/src` and `packages/mcp/src` (and the `bin/` shims) and fails when any of them contains `child_process` in an import, `require` or dynamic `import()`. The `hook-check` module graph (`cli.ts`, `parse-command.ts`, `validate-name.ts`, `gate.ts`, `render.ts`, `node-deps.ts`, `file-cache.ts`) is named in the test so a failure points at the path of Requirement 9.11.1. The same test asserts that `packages/gate/src/git.ts` and `packages/gate/src/git.test.ts` do not exist.

### Hook contract (probe-verified, plus open checks)

The kiro-cli contract (A1–A4, A7–A9) was verified by the probe and is encoded in automated tests of `hook-check` that need no Kiro runtime: the recorded stdin shape (including `tool_input.cwd: null`), exit 0 for non-install commands, exit 2 with the block message on stderr for `npm install request` and `pip install nose`, exit 0 for `npm install undici`, exit 0 on malformed stdin or a missing `tool_input.command`, and never exit 1 from `hook-check`. A scripted end-to-end session, when run by hand, uses `kiro-cli chat --v3 --no-interactive --trust-workspace` (without `--v3` the hook is silently skipped).

Two checks stay manual and open: the manual checklist in task 6.3 checks A5 in the Kiro IDE (hook loading, matcher `shell`, stdin shape, exit 2 blocks, exit 1 does not) and records the result and per-surface differences in the Journal; the `Stop` event was recorded on kiro-cli 3.8.1 (A6) and `fixtures/hooks/stop-event.json` is the recorded input of the tests. `Stop` in the Kiro IDE stays unchecked. The live Kiro steps cannot be Vitest tests.

### MCP server testing

`packages/mcp`'s tool handlers are tested **in-process** using the MCP SDK's in-memory/linked transport pair (client and server connected directly in the test process, no `spawn`) against `fixtureMode: true` — this avoids spawning a subprocess for every test while still exercising the real `McpServer`/`registerTool` wiring and JSON Schema validation path. One additional smoke test spawns the actual `bin/necropolis-mcp.js` as a child process over real stdio (fixture mode, one `check_package` call, one `audit_manifest` call) to confirm the shebang/bin entry and the stdout-is-protocol-only discipline hold end-to-end; this single spawned test is deliberately kept to one or two calls given the "high-cost operations" guidance (process spawn cost), not run per-property.

## Risks and Open Questions

1. **Hook contract: verified on kiro-cli 3.8.1 only.** Assumptions A1–A4 and A7–A9 were verified by an external probe on 2 December 2026 (kiro-cli 3.8.1, v3 engine) and the design relies on them: stdin shape, matcher `shell`, exit 2 as the only blocking code, v3-only hook loading, and stderr wording that steers the agent. A6 (the `Stop` command hook and its event) was verified on kiro-cli 3.8.1 as well. Two things stay unverified and must not be relied on: the Kiro IDE (A5, and `Stop` there) and `agent`-type hooks. The `Stop` event holds no prompt, so the Journal omits it, and the entry is derived by reading files, with no program run (see "Journal Entry Format" for the limitation that files are selected by modification time since the previous entry). If A5 fails, only `hook-check` input extraction or the exit-code handling would change; parsing, validation, verdict and rendering consume a plain `commandLine: string` and are unaffected. The probe also showed that a hook can fail silently: a session on the v2 engine does not load `.kiro/hooks/*.json`, so the install runs unchecked. Documentation, scripted tests and the demo recording must use `--v3` and `--trust-workspace`.
2. **A hook *timeout* (external kill) cannot be made Fail-Open by the gate process itself.** The probe showed that exit code 1 does not block, so a gate that crashes or fails to start (non-zero exit other than 2) lets the install run, which is the intended Fail_Open. What a hook timeout does to the tool call was not probed and is not assumed. Mitigation: keep the 15-second hook timeout above the 10-second per-request Core timeout plus process start, make non-install commands exit before any network or Core import, and record observed timing in the Journal.
3. **`checkPackage` is a new `core-analysis` export, not yet implemented.** This design treats it as an addition to `packages/core` that must land (or already exist) before `mcp-gate` tasks can call it; if `core-analysis`'s tasks are already closed, the `mcp-gate` implementation plan must add this file under the same SPDX header and testing conventions as the rest of `core`, which is a cross-spec dependency worth flagging explicitly to whoever sequences the task lists.
4. **Matcher `shell` is verified for kiro-cli 3.8.1 (A3), not for the IDE.** The probe confirmed that `shell` matches the shell tool `execute_bash`. If the IDE check (A5) shows that `shell` does not match there, the fix is an explicit matcher for the tool name verified in the IDE, plus the Fallback_Hook (Req 8.12) for that surface only. No such change is made before the check fails.
5. **Two small Node-only file-cache implementations (one in `gate`, one in `mcp`) are intentionally duplicated** rather than factored into a shared package, to avoid adding a package `structure.md` does not name; if a third consumer ever needs the same cache, that would be the trigger to revisit, not now.
