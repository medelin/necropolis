# Implementation Plan: mcp-gate

## Overview

Build the install-time gate in this order: a hook-contract spike, the command-line parser, the Core `checkPackage` export with the missing `undici` fixtures, the gate verdict on fixtures, hook wiring, live mode with the file cache, the `report-on-stop` hook, and last the droppable MCP server. Nothing before task 10 imports from or depends on `packages/mcp`. All `.ts` files follow the design's type-stripping rules: no `enum`, no `namespace`, no parameter properties, and relative imports use the `.js` extension. Every new source file starts with `// SPDX-License-Identifier: AGPL-3.0-only`. Each top-level task ends with `npm test` passing from the repository root.

## Tasks

- [ ] 1. Spike: verify the Kiro Pre Tool Use hook contract
  - Write `.kiro/hooks/deps-gate.json` as the smallest blocking hook: `version: "v1"`, name `deps-gate`, trigger `PreToolUse`, matcher `shell` (design "Hook Files"), action type `command`, one hard-coded command, timeout 15
  - The command copies stdin to `${TMPDIR:-/tmp}/necropolis-hook-event.json`, exits 2 with a one-line stderr message when stdin contains the literal marker `necropolis-spike-block`, and exits 0 otherwise. It calls no `gate` code and no other repository file.
  - Run it by hand in a Kiro IDE session and in a `kiro-cli` session: one shell call without the marker (must run) and one with the marker (must be blocked, and the agent must see the stderr text)
  - Record, for each surface: the JSON field that carries the shell command line (A1, A2), the tool name and whether matcher `shell` matched or an explicit regex was needed (A3), the blocking exit code and where stderr went (A4), any IDE vs CLI difference (A5), and the working directory the hook command ran in and whether a `node packages/gate/bin/gate.js` style relative path resolves (needed by task 6)
  - Verify A6 separately: a throwaway `agent`-type `SessionStart` hook injects its prompt, and a `Stop` command hook fires once per turn. Delete the throwaway hooks afterwards.
  - Update `.kiro/specs/mcp-gate/design.md`: in the "Hook Files" section, change each of A1–A6 from unverified to verified or failed with the observed facts; fix the `deps-gate.json` example (matcher, stdin field name, the command that launches `gate`, timeout); update Risks items 1 and 4
  - Update the "Assumptions about the Kiro hook contract" list in the `.kiro/specs/mcp-gate/requirements.md` Introduction to the observed facts, as Requirement 8.11 demands. Change no acceptance criterion.
  - Write the findings with the date into `docs/kiro-journal.md` (create it with a title line if missing)
  - Decide and record the enforcement path per surface. If the command hook blocks on a surface, keep the command-hook path. If it does not, create `.kiro/hooks/deps-gate-agent.json` exactly as the design's "Fallback agent hook" section shows, and note that tasks 6.1–6.3 follow the fallback for that surface.
  - Leave `.kiro/hooks/deps-gate.json` in a working state. Task 6 replaces its command.
  - Do not edit `.gitignore`; `.kiro` must stay tracked
  - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.11, 8.12_

- [ ] 2. Command-line parser and gate package scaffold
  - [ ] 2.1 Scaffold `packages/gate` and register it as a workspace
    - Create `packages/gate/package.json` (name `@necropolis/gate`, `"type": "module"`, dependency `"@necropolis/core": "*"`, `bin: { "gate": "./bin/gate.js" }`, devDependencies `vitest` and `fast-check`), `tsconfig.json` (same strict NodeNext settings as `packages/core`), and `vitest.config.ts`
    - Create `packages/gate/bin/gate.js`: a plain-JS shim with a shebang that runs `import "../src/cli.ts"`
    - Create a placeholder `packages/gate/src/cli.ts` that exits 0, so the shim runs
    - Add `packages/gate` to the root `package.json` workspaces array and make the root `npm test` run every workspace's tests with `--run` (no watch mode)
    - Create `docs/third-party.md` if it does not exist and list the licence of every current direct dependency of every workspace (including `vitest` and `fast-check`), each MIT, ISC, BSD or Apache-2.0
    - Run `npm install` locally only
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

  - [ ] 2.2 Implement `packages/gate/src/parse-command.ts` exporting `parseCommandLine(commandLine: string): ParsedCommand` plus `InstallRequest`, `ParseNote`, `ParsedCommand` types
    - Follow the design's tokenizer and grammar: segment splitting on `&&`, `||`, `;`, `|`, newline outside quotes; quote removal; `sudo` and `NAME=value` prefixes consumed
    - Recognise `pip install`, `uv add`, `npm install`, `npm i`, `pnpm add`, `yarn add`. Apply the pypi and npm package-argument rules, the skipped-argument table with its Note texts, the `-r`/`--requirement` Note, and the unresolved `$(`, backtick and `$` rule.
    - Pure string-to-data code with no `node:*` import and no execution of any input
    - Unit tests in `parse-command.test.ts`: one example per grammar shape, per skip category, per Note text, plus `sudo` and env-prefix input, the empty `npm install` case and a bare `npx pkg` case
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14_

  - [ ] 2.3 Write property test for parsing exactness
    - **Property 1: Command-line parsing is exact (completeness and soundness)**
    - Generate lists of valid pip, uv, npm, pnpm and yarn install invocations with random valid packages, optional versions, flags and extra segments joined by `&&`, `||`, `;`, `|` or newline. Render them to text, parse, and assert the returned packages equal exactly the generated ones, in order.
    - Tag comment: `// Feature: mcp-gate, Property 1: Command-line parsing is exact (completeness and soundness)`
    - File: `packages/gate/src/parse-command.exact.property.test.ts`
    - **Validates: Requirements 1.15**

  - [ ]* 2.4 Write property test for command lines without an install command
    - **Property 2: No Install_Command yields no Install_Request**
    - Tag comment: `// Feature: mcp-gate, Property 2: No Install_Command yields no Install_Request`
    - File: `packages/gate/src/parse-command.negative.property.test.ts`
    - **Validates: Requirements 1.16**

  - [ ]* 2.5 Write property test that the parser never throws
    - **Property 3: Parser never throws**
    - Use `fc.string()` and a hostile generator with unbalanced quotes, `$(`, backticks and NUL bytes
    - Tag comment: `// Feature: mcp-gate, Property 3: Parser never throws`
    - File: `packages/gate/src/parse-command.robust.property.test.ts`
    - **Validates: Requirements 1.14**

  - [ ]* 2.6 Write property test that the parser causes no side effect
    - **Property 4: The parser never causes execution**
    - Spy on `child_process`, `fs` and `process.env` access, run the parser on hostile input, and assert no spy fired
    - Tag comment: `// Feature: mcp-gate, Property 4: The parser never causes execution`
    - File: `packages/gate/src/parse-command.pure.property.test.ts`
    - **Validates: Requirements 1.13**

- [ ] 3. Core `checkPackage` export and `undici` fixtures
  - [ ] 3.1 Add `packages/core/src/check-package.ts` exporting `checkPackage(ecosystem, name, version, deps): Promise<CheckPackageResult>` and `CheckPackageResult`
    - Extract the per-package registry lookup that `audit.ts` already performs into a shared internal helper, so `audit()` and `checkPackage()` run one code path. Do not change any scoring rule, threshold or state.
    - Run a single-item OSV lookup only when a version is given. Apply the existing limited fetch, `safeRegistryUrl` handling and fixture-mode adapter.
    - A `FixtureNotFoundError` or any registry failure yields state `unknown` with an evidence item whose fact names the failed URL
    - Re-export `checkPackage`, `CheckPackageResult`, `State`, `EvidenceItem`, `Successor`, `CoreDeps`, `Cache`, `Clock` and `FetchFn` from `packages/core/src/index.ts`
    - Tests in `check-package.test.ts` using existing fixtures: `nose` and `pycrypto` → `wreck`, `request` → `wreck`, an alive package, an unknown package, a missing fixture → `unknown`. The existing `audit` tests must still pass unchanged.
    - _Requirements: 3.1, 3.7, 6.6, 10.4_

  - [ ] 3.2 Add the `undici` fixtures
    - Add `undici` to `NPM_TARGETS` in `scripts/capture-fixtures.ts` and run it once, with network access, for that package only, producing `fixtures/npm/undici-latest.json` and `fixtures/npm/undici-full.json` with the same `capturedAt` envelope as the other npm fixtures
    - Add a test in `packages/core/src/check-package.test.ts` (fixture mode, clock set to the fixture `capturedAt`) asserting `undici` is `alive` and not contaminated
    - If network access is unavailable, stop and report it. Do not hand-write fixture content.
    - _Requirements: 6.7, 6.8_

- [ ] 4. Gate verdict on fixtures
  - [ ] 4.1 Implement `packages/gate/src/validate-name.ts` with `validatePypiName`, `validateNpmName` and `validateVersion`
    - PEP 503 normalisation then the PEP 508 name check; npm lowercase check with the 214-character ceiling counted on the full `@scope/name`; discard a version that is not an exact version of its ecosystem and return a Note
    - Pure functions with no `node:*` import
    - Unit tests in `validate-name.test.ts`: leading dot, 215-character name, uppercase scope, normalisation of `_` and `.`, a range as version
    - _Requirements: 2.1, 2.2, 2.4_

  - [ ] 4.2 Implement `packages/gate/src/types.ts` and `packages/gate/src/gate.ts` exporting `runGate(commandLine, deps)`
    - Call `parseCommandLine`, validate each request, call `checkPackage` only for valid requests, and build `PackageCheck` and `GateResult` as in the design
    - `isBlocked`: `wreck` or `contaminated` blocks; `alive`, `adrift`, `unknown` and `invalid` do not. The verdict is `block` iff any check is blocked.
    - Record a Note for each invalid name, for state `unknown` ("no signal" plus the failure evidence), and for a package with no pinned version ("not checked for vulnerabilities"). A top-level try/catch sets verdict `allow` and `internalError`.
    - Use the Core config thresholds only
    - Unit tests in `gate.test.ts` with a stubbed `checkPackage`: one example per row of the design's verdict table, an invalid name makes no fetch call, a Fail_Open package does not hide a block from another package, no install command gives `allow` with no Notes
    - _Requirements: 2.3, 2.5, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.2, 4.3, 4.4_

  - [ ]* 4.3 Write property test that only validated names reach a lookup
    - **Property 5: Validated names only reach a request**
    - Tag comment: `// Feature: mcp-gate, Property 5: Validated names only reach a request`
    - File: `packages/gate/src/gate.names.property.test.ts`
    - **Validates: Requirements 2.3, 2.5**

  - [ ]* 4.4 Write property test for the verdict fold
    - **Property 6: Verdict is a deterministic function of state and contamination**
    - Tag comment: `// Feature: mcp-gate, Property 6: Verdict is a deterministic function of state and contamination`
    - File: `packages/gate/src/gate.verdict.property.test.ts`
    - **Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.8, 4.4**

  - [ ]* 4.5 Write property test for fail-open
    - **Property 7: Core state `unknown` or an internal error never blocks alone**
    - Tag comment: `// Feature: mcp-gate, Property 7: Core state unknown or an internal error never blocks alone`
    - File: `packages/gate/src/gate.failopen.property.test.ts`
    - **Validates: Requirements 4.1, 4.2, 4.3**

  - [ ] 4.6 Implement `packages/gate/src/render.ts` exporting `renderBlockMessage`, `renderAllowNotes` and `renderJson`
    - Use the design's block-message template and state-label table. `plainText` strips control characters and caps each line at 300 characters.
    - Print a source URL only when it is non-empty, otherwise print `(link withheld)`. Print the successor as a suggestion with its source, the contamination count, ring count and advisory ids, and the closing instruction for the with-successor and no-successor cases.
    - The word "dead" appears only for an explicit signal (`deprecated`, `yanked`, `inactive`); age alone renders as "silent since <year>" or "presumed lost"
    - Unit tests in `render.test.ts`: one example per label row, successor and no-successor endings, contaminated example, a grep-style assertion that "dead" never appears for presumed or unknown states
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.11_

  - [ ]* 4.7 Write property test for output escaping
    - **Property 9: Output never contains an unvalidated URL or an unescaped control character**
    - Tag comment: `// Feature: mcp-gate, Property 9: Output never contains an unvalidated URL or an unescaped control character`
    - File: `packages/gate/src/render.property.test.ts`
    - **Validates: Requirements 5.7, 5.8**

  - [ ] 4.8 Implement `packages/gate/src/node-deps.ts` (fixture mode and Node `fetch`/clock only) and the real `packages/gate/src/cli.ts`
    - `node-deps.ts`: build `CoreDeps` with `fixtureMode` when `NECROPOLIS_FIXTURES=1` and a no-op `Cache`; the live cache arrives in task 7
    - `cli.ts`: `gate "<command line>"` (argument or stdin), `gate check <pypi|npm> <name>[@version]`, and `--json`. Block → message on stderr, exit 2. Allow → Notes on stderr, exit 0. Usage error on a manual subcommand → usage on stderr, exit 1. An internal error → Note, exit 0.
    - CLI acceptance tests in `cli.test.ts` run `runGate` or the CLI entry in-process in fixture mode with the clock set to the fixture `capturedAt`: `npm install request` blocks with successor `got` and its source, `pip install nose` blocks with successor `pytest` and its source, `npm install undici` allows, a chained `npm install left-pad && pip install flask` blocks, `gate check npm request` blocks, a bad ecosystem exits 1. No test issues a network request.
    - _Requirements: 5.9, 5.10, 5.11, 6.4, 6.5, 6.6, 6.8, 7.1, 7.3, 7.4, 8.9, 8.10_

- [ ] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Wire `deps-gate` to the gate CLI
  - [ ] 6.1 Add the `hook-check` subcommand in `packages/gate/src/hook-check.ts` and register it in `cli.ts`
    - Read the hook event JSON from stdin and take the command line from the field recorded in task 1. No command line in the event → exit 0. Never pass the command line through a shell or an argv expansion.
    - Run `runGate`. Block → `renderBlockMessage` on stderr, exit 2. Allow → Notes on stderr, exit 0. Any failure of the subcommand itself, including unparseable stdin → Note, exit 0.
    - Tests in `hook-check.test.ts` spawn `node packages/gate/bin/gate.js hook-check` with `NECROPOLIS_FIXTURES=1` and a hook-event JSON on stdin, using the event shape recorded in task 1: `npm install request` → exit 2 and stderr contains `got`; `pip install nose` → exit 2 and stderr contains `pytest`; `npm install undici` → exit 0; event without a command → exit 0; garbage stdin → exit 0
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.7, 8.8_

  - [ ] 6.2 Replace the spike command in `.kiro/hooks/deps-gate.json`
    - Keep the matcher and timeout verified in task 1. The command launches `node packages/gate/bin/gate.js hook-check` using the path form verified in task 1 (workspace bins are not on `PATH`), and forwards `NECROPOLIS_FIXTURES` from the session environment.
    - Add a test that parses the hook file and asserts: name, trigger `PreToolUse`, action type `command`, and that the command references `hook-check` and no `packages/mcp` path
    - If task 1 found a surface where the command hook does not block, keep `.kiro/hooks/deps-gate-agent.json` for that surface, and update its prompt to the exact `gate "<command line>"` invocation that works from the workspace root
    - After this task the demo works: `npm install request` blocked, `pip install nose` blocked, `npm install undici` passes
    - _Requirements: 8.1, 8.6, 8.9, 8.10, 8.12_

  - [ ] 6.3 Write the enforcement section of `docs/architecture.md`
    - Create `docs/architecture.md` if it does not exist. Describe the hook flow (hook → `gate hook-check` → Core) and, per surface (IDE, CLI), whether enforcement is a hard block (command hook) or depends on the agent following a prompt (fallback hook), using the task 1 results.
    - Mention the known gap: a hook process killed by the hook timeout cannot fail open from inside the gate
    - _Requirements: 8.11, 8.13_

- [ ] 7. Live mode and file cache
  - [ ] 7.1 Implement `packages/gate/src/file-cache.ts` exporting `makeFileCache(cacheDir?)`
    - One file per URL named `<sha256-hex(url)>.json` in `~/.cache/necropolis/` holding `{ url, storedAt, ttlMs, body }`; atomic write via temporary file and `rename`; entry valid for 24 hours by the injected clock; corrupt, missing or expired files are a miss
    - If the directory cannot be created, return a no-op cache and report that so the caller can add a Note
    - Unit tests in `file-cache.test.ts` with a temporary directory and a fake clock: hit within 24 h, miss at 24 h, corrupt file is a miss, unwritable directory falls back to the no-op cache, a partial `.tmp` file never shadows a valid entry
    - _Requirements: 6.1, 6.2, 6.3_

  - [ ]* 7.2 Write property test for cache round-trip within the TTL
    - **Property 8: Cache round-trip within TTL**
    - Tag comment: `// Feature: mcp-gate, Property 8: Cache round-trip within TTL`
    - File: `packages/gate/src/file-cache.property.test.ts`
    - **Validates: Requirements 6.1, 6.2**

  - [ ] 7.3 Add live mode to `node-deps.ts` and the `gate audit` subcommand
    - When `NECROPOLIS_FIXTURES` is not `1`: Node `fetch`, system clock and `makeFileCache()`; a cache Note when the directory is unusable. When it is `1`: no `FileCache` is created, read or written.
    - `gate audit <path>`: only `requirements.txt` or `package.json` file names; read the file, call Core `audit()`, print `renderMarkdown`; print the Core 150-package warning when present; a missing, unreadable or unsupported path → usage on stderr, exit 1
    - Tests in `cli.audit.test.ts` (fixture mode, the sample manifests in `fixtures/`) and `node-deps.test.ts` with an injected fake `fetch` proving: fixture mode never touches the cache directory, and live mode answers a repeated URL from the cache without a second fetch. No test reaches the network.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 7.2, 7.4, 7.5_

- [ ] 8. `report-on-stop` hook
  - [ ] 8.1 Implement `packages/gate/src/journal.ts` and the `journal-entry` subcommand in `cli.ts`
    - Read the Stop event from stdin and write one entry in the design's "Journal Entry Format": ISO timestamp from the injected clock, surface, spec/task, prompt, what was done, follow-up. Use `"unknown"` for any field the event does not carry, and "Nothing — no file change or task progress detected this turn." when applicable.
    - Create `docs/kiro-journal.md` with the title `# Kiro Journal` if missing; append only (`appendFile`); write only the derived fields, with control characters stripped and length capped; never write the raw event or any environment value; always exit 0. The journal path is a parameter so tests use a temporary directory.
    - Use the Stop event fields recorded in task 1
    - Tests in `journal.test.ts`: append leaves earlier bytes unchanged, missing file gets the title line, unknown-field fallback, an environment variable set in the test never appears in the output, hostile prompt text is stripped and capped
    - _Requirements: 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [ ] 8.2 Add `.kiro/hooks/report-on-stop.json`
    - Name `report-on-stop`, trigger `Stop`, action type `command` that runs `node packages/gate/bin/gate.js journal-entry` (path form from task 1), timeout 10, exactly one hook entry so it fires once per turn
    - Add a test that parses the file and asserts name, trigger, action type and the single-entry shape
    - _Requirements: 9.1, 9.8_

- [ ] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 10. MCP server (droppable; delete this task and `packages/mcp` without affecting tasks 1–8)
  - [ ]* 10.1 Scaffold `packages/mcp` and implement the `check_package` tool
    - Create `packages/mcp/package.json` (name `@necropolis/mcp`, dependencies `@necropolis/core` and `@modelcontextprotocol/sdk`, `bin: { "necropolis-mcp": "./bin/necropolis-mcp.js" }`), `tsconfig.json`, `vitest.config.ts`, the one-line shim `bin/necropolis-mcp.js`, and add `packages/mcp` to the root workspaces array
    - Add `@modelcontextprotocol/sdk` (MIT) to `docs/third-party.md`
    - `src/server.ts` creates `McpServer` and connects `StdioServerTransport`; logging goes to stderr only. `src/node-deps.ts` builds `CoreDeps` like the gate (fixture mode on `NECROPOLIS_FIXTURES=1`, otherwise Node `fetch`, clock and a small file cache copy). `src/errors.ts` maps failures to `isError` tool results.
    - `src/tools/check-package.ts`: the input and output schemas from the design, calling Core `checkPackage`, validating names and versions with the same rules as the gate, and printing Registry_Text and URLs under the gate's escaping rules. No scoring code.
    - Tests with the SDK linked in-memory transport in fixture mode: `request` → `wreck` with evidence and successor `got`; `undici` → `alive`; invalid ecosystem or name → tool error and the server keeps serving; one smoke test spawns `bin/necropolis-mcp.js` over real stdio in fixture mode and makes one `check_package` call
    - _Requirements: 10.1, 10.2, 10.4, 10.5, 10.6, 10.7, 11.1, 11.2, 11.3, 11.4_

  - [ ]* 10.2 Implement the `audit_manifest` tool and register the server in `.kiro/settings/mcp.json`
    - `src/tools/audit-manifest.ts`: input `kind` plus exactly one of `content` or `path`; returns the Core `AuditResult` and the Core Markdown report; an unreadable `path` or invalid input → tool error, server keeps running
    - Create or update `.kiro/settings/mcp.json` to register `necropolis-mcp` with `command` and `args` only (`node` with `packages/mcp/bin/necropolis-mcp.js`, since workspace bins are not on `PATH`), no `env`, no secret, token or credential. Keep any server already registered there.
    - Tests: in-memory transport audit of the sample manifest in `fixtures/` returns a result that validates against Core's `audit-schema.json` plus Markdown; both `content` and `path` forms work; neither or both given → tool error; a test that reads `.kiro/settings/mcp.json` and asserts it contains no `env`, `token`, `key` or `secret` field; a test that `packages/gate` source contains no import from `packages/mcp`
    - _Requirements: 10.3, 10.4, 10.6, 10.8, 10.9, 11.5, 11.7_

- [ ] 11. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Task 10 is optional as a whole because the MCP server is droppable; its sub-tasks carry the `*`.
- Task 1 is a manual verification spike in live Kiro sessions. Tasks 6, 7 and 8 use the field names and path forms it records.
- Tests never issue live network requests. Task 3.2 is the only step that needs the network, and only to capture the `undici` fixtures.
- Do not edit `LICENSE` or `docs/provenance.md`. Do not add `.kiro` or any subfolder to `.gitignore`.
- Keep out of scope what Requirement 11.7 lists: no `suggest_successor` tool, no custom agent, no file-save hook, no GitHub API call, no other ecosystem, no lock-file parsing.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1", "3.2"] },
    { "id": 2, "tasks": ["2.2", "4.1"] },
    { "id": 3, "tasks": ["2.3", "2.4", "2.5", "2.6", "4.2"] },
    { "id": 4, "tasks": ["4.3", "4.4", "4.5", "4.6"] },
    { "id": 5, "tasks": ["4.7", "4.8"] },
    { "id": 6, "tasks": ["5"] },
    { "id": 7, "tasks": ["6.1"] },
    { "id": 8, "tasks": ["6.2", "6.3", "7.1"] },
    { "id": 9, "tasks": ["7.2", "7.3"] },
    { "id": 10, "tasks": ["8.1"] },
    { "id": 11, "tasks": ["8.2"] },
    { "id": 12, "tasks": ["9"] },
    { "id": 13, "tasks": ["10.1"] },
    { "id": 14, "tasks": ["10.2"] },
    { "id": 15, "tasks": ["11"] }
  ]
}
```
