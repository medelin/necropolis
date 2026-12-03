# Implementation Plan: mcp-gate

## Overview

The hook contract was verified by an external probe on 2 December 2026 (task 1, already complete; see the Introduction of `requirements.md` and "Hook Files" in `design.md`). Build the install-time gate in this order: the command-line parser, the Core `checkPackage` export with the missing `undici` fixtures, the gate verdict on fixtures, hook wiring, live mode with the file cache, the `report-on-stop` hook, and last the droppable MCP server. The `Stop` command hook was verified on kiro-cli 3.8.1 (A6, recorded event in `fixtures/hooks/stop-event.json`); it carries only `session_id`, `hook_event_name` and `cwd`. Still unverified: the Kiro IDE (A5, and `Stop` there) and `agent`-type hooks. Task 6.3 documents A5 as unverified. Nothing before task 10 imports from or depends on `packages/mcp`. All `.ts` files follow the design's type-stripping rules: no `enum`, no `namespace`, no parameter properties, and relative imports use the `.js` extension. Every new source file starts with `// SPDX-License-Identifier: AGPL-3.0-only`. Each top-level task ends with `npm test` passing from the repository root.

## Tasks

- [x] 1. Hook-contract spike (completed by external probe, 2 Dec 2026)
  - Run outside this repository on 2 December 2026 with kiro-cli 3.8.1 (v3 engine, Linux). Nothing in this task creates a file under `.kiro/hooks` or edits `.gitignore`.
  - VERIFIED: hook file shape (`version` `v1`, trigger `PreToolUse`, matcher `shell`, action type `command`, timeout 15; the command runs with the workspace root as working directory)
  - VERIFIED: stdin is one JSON object with `tool_name` (`execute_bash`), `tool_input.command` and `tool_input.cwd`; `tool_input.cwd` may be null, and the top-level `cwd` is then used
  - VERIFIED: only exit code 2 blocks the tool call (exit 1 does not); the agent receives the hook's stderr verbatim
  - VERIFIED: hooks load only in the v3 engine; scripted sessions need `--v3` and `--trust-workspace`, and `--trust-all-tools` does not bypass the hook
  - VERIFIED: the agent may call an absolute path (`/usr/bin/npm install request`) and may chain commands (`cd app && npm install request`)
  - VERIFIED: the wording of stderr steers the agent; a message that names exactly one successor and ends with "Install <successor> instead." led the agent to install it
  - NOT verified: behaviour in the Kiro IDE (A5), and `agent`-type hooks. The `Stop` command hook was later verified on kiro-cli 3.8.1 (A6, task 8.3). No fallback agent hook is created now.
  - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.11, 8.12_

- [x] 2. Command-line parser and gate package scaffold
  - [x] 2.1 Scaffold `packages/gate` and register it as a workspace
    - Create `packages/gate/package.json` (name `@necropolis/gate`, `"type": "module"`, dependency `"@necropolis/core": "*"`, `bin: { "gate": "./bin/gate.js" }`, devDependencies `vitest` and `fast-check`), `tsconfig.json` (same strict NodeNext settings as `packages/core`), and `vitest.config.ts`
    - Create `packages/gate/bin/gate.js`: a plain-JS shim with a shebang that runs `import "../src/cli.ts"`
    - Create a placeholder `packages/gate/src/cli.ts` that exits 0, so the shim runs
    - Add `packages/gate` to the root `package.json` workspaces array and make the root `npm test` run every workspace's tests with `--run` (no watch mode)
    - Create `docs/third-party.md` if it does not exist and list the licence of every current direct dependency of every workspace (including `vitest` and `fast-check`), each MIT, ISC, BSD or Apache-2.0
    - Run `npm install` locally only
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

  - [x] 2.2 Implement `packages/gate/src/parse-command.ts` exporting `parseCommandLine(commandLine: string): ParsedCommand` plus `InstallRequest`, `ParseNote`, `ParsedCommand` types
    - Follow the design's tokenizer and grammar: segment splitting on `&&`, `||`, `;`, `|`, newline outside quotes; quote removal; `sudo` and `NAME=value` prefixes consumed
    - Recognise `pip install`, `uv add`, `npm install`, `npm i`, `pnpm add`, `yarn add`. Apply the pypi and npm package-argument rules, the skipped-argument table with its Note texts, the `-r`/`--requirement` Note, and the unresolved `$(`, backtick and `$` rule.
    - Pure string-to-data code with no `node:*` import and no execution of any input
    - Unit tests in `parse-command.test.ts`: one example per grammar shape, per skip category, per Note text, plus `sudo` and env-prefix input, the empty `npm install` case and a bare `npx pkg` case
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14_

  - [x] 2.3 Write property test for parsing exactness
    - **Property 1: Command-line parsing is exact (completeness and soundness)**
    - Generate lists of valid pip, uv, npm, pnpm and yarn install invocations with random valid packages, optional versions, flags and extra segments joined by `&&`, `||`, `;`, `|` or newline. Render them to text, parse, and assert the returned packages equal exactly the generated ones, in order.
    - Tag comment: `// Feature: mcp-gate, Property 1: Command-line parsing is exact (completeness and soundness)`
    - File: `packages/gate/src/parse-command.exact.property.test.ts`
    - **Validates: Requirements 1.15**

  - [x]* 2.4 Write property test for command lines without an install command
    - **Property 2: No Install_Command yields no Install_Request**
    - Tag comment: `// Feature: mcp-gate, Property 2: No Install_Command yields no Install_Request`
    - File: `packages/gate/src/parse-command.negative.property.test.ts`
    - **Validates: Requirements 1.16**

  - [x]* 2.5 Write property test that the parser never throws
    - **Property 3: Parser never throws**
    - Use `fc.string()` and a hostile generator with unbalanced quotes, `$(`, backticks and NUL bytes
    - Tag comment: `// Feature: mcp-gate, Property 3: Parser never throws`
    - File: `packages/gate/src/parse-command.robust.property.test.ts`
    - **Validates: Requirements 1.14**

  - [x]* 2.6 Write property test that the parser causes no side effect
    - **Property 4: The parser never causes execution**
    - Spy on `child_process`, `fs` and `process.env` access, run the parser on hostile input, and assert no spy fired
    - Tag comment: `// Feature: mcp-gate, Property 4: The parser never causes execution`
    - File: `packages/gate/src/parse-command.pure.property.test.ts`
    - **Validates: Requirements 1.13**

- [x] 3. Core `checkPackage` export and `undici` fixtures
  - [x] 3.1 Add `packages/core/src/check-package.ts` exporting `checkPackage(ecosystem, name, version, deps): Promise<CheckPackageResult>` and `CheckPackageResult`
    - Extract the per-package registry lookup that `audit.ts` already performs into a shared internal helper, so `audit()` and `checkPackage()` run one code path. Do not change any scoring rule, threshold or state.
    - Run a single-item OSV lookup only when a version is given. Apply the existing limited fetch, `safeRegistryUrl` handling and fixture-mode adapter.
    - A `FixtureNotFoundError` or any registry failure yields state `unknown` with an evidence item whose fact names the failed URL
    - Re-export `checkPackage`, `CheckPackageResult`, `State`, `EvidenceItem`, `Successor`, `CoreDeps`, `Cache`, `Clock` and `FetchFn` from `packages/core/src/index.ts`
    - Tests in `check-package.test.ts` using existing fixtures: `nose` and `pycrypto` → `wreck`, `request` → `wreck`, an alive package, an unknown package, a missing fixture → `unknown`. The existing `audit` tests must still pass unchanged.
    - _Requirements: 3.1, 3.7, 6.6, 10.4_

  - [x] 3.2 Add the `undici` fixtures
    - Add `undici` to `NPM_TARGETS` in `scripts/capture-fixtures.ts` and run it once, with network access, for that package only, producing `fixtures/npm/undici-latest.json` and `fixtures/npm/undici-full.json` with the same `capturedAt` envelope as the other npm fixtures
    - Add a test in `packages/core/src/check-package.test.ts` (fixture mode, clock set to the fixture `capturedAt`) asserting `undici` is `alive` and not contaminated
    - If network access is unavailable, stop and report it. Do not hand-write fixture content.
    - _Requirements: 6.7, 6.8_

- [x] 4. Gate verdict on fixtures
  - [x] 4.1 Implement `packages/gate/src/validate-name.ts` with `validatePypiName`, `validateNpmName` and `validateVersion`
    - PEP 503 normalisation then the PEP 508 name check; npm lowercase check with the 214-character ceiling counted on the full `@scope/name`; discard a version that is not an exact version of its ecosystem and return a Note
    - Pure functions with no `node:*` import
    - Unit tests in `validate-name.test.ts`: leading dot, 215-character name, uppercase scope, normalisation of `_` and `.`, a range as version
    - _Requirements: 2.1, 2.2, 2.4_

  - [x] 4.2 Implement `packages/gate/src/types.ts` and `packages/gate/src/gate.ts` exporting `runGate(commandLine, deps)`
    - Call `parseCommandLine`, validate each request, call `checkPackage` only for valid requests, and build `PackageCheck` and `GateResult` as in the design
    - `isBlocked`: `wreck` or `contaminated` blocks; `alive`, `adrift`, `unknown` and `invalid` do not. The verdict is `block` iff any check is blocked.
    - Record a Note for each invalid name, for state `unknown` ("no signal" plus the failure evidence), and for a package with no pinned version ("not checked for vulnerabilities"). A top-level try/catch sets verdict `allow` and `internalError`.
    - Use the Core config thresholds only
    - Unit tests in `gate.test.ts` with a stubbed `checkPackage`: one example per row of the design's verdict table, an invalid name makes no fetch call, a Fail_Open package does not hide a block from another package, no install command gives `allow` with no Notes
    - _Requirements: 2.3, 2.5, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.2, 4.3, 4.4_

  - [x]* 4.3 Write property test that only validated names reach a lookup
    - **Property 5: Validated names only reach a request**
    - Tag comment: `// Feature: mcp-gate, Property 5: Validated names only reach a request`
    - File: `packages/gate/src/gate.names.property.test.ts`
    - **Validates: Requirements 2.3, 2.5**

  - [x]* 4.4 Write property test for the verdict fold
    - **Property 6: Verdict is a deterministic function of state and contamination**
    - Tag comment: `// Feature: mcp-gate, Property 6: Verdict is a deterministic function of state and contamination`
    - File: `packages/gate/src/gate.verdict.property.test.ts`
    - **Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.8, 4.4**

  - [x]* 4.5 Write property test for fail-open
    - **Property 7: Core state `unknown` or an internal error never blocks alone**
    - Tag comment: `// Feature: mcp-gate, Property 7: Core state unknown or an internal error never blocks alone`
    - File: `packages/gate/src/gate.failopen.property.test.ts`
    - **Validates: Requirements 4.1, 4.2, 4.3**

  - [x] 4.6 Implement `packages/gate/src/render.ts` exporting `renderBlockMessage`, `renderAllowNotes` and `renderJson`
    - Use the design's block-message template and state-label table. `plainText` strips control characters and caps each line at 300 characters.
    - Print a source URL only when it is non-empty, otherwise print `(link withheld)`. Print the successor as a suggestion with its source, the contamination count, ring count and advisory ids, and the closing instruction for the with-successor and no-successor cases.
    - The word "dead" appears only for an explicit signal (`deprecated`, `yanked`, `inactive`); age alone renders as "silent since <year>" or "presumed lost"
    - Unit tests in `render.test.ts`: one example per label row, successor and no-successor endings, contaminated example, a grep-style assertion that "dead" never appears for presumed or unknown states
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.11_

  - [x]* 4.7 Write property test for output escaping
    - **Property 9: Output never contains an unvalidated URL or an unescaped control character**
    - Tag comment: `// Feature: mcp-gate, Property 9: Output never contains an unvalidated URL or an unescaped control character`
    - File: `packages/gate/src/render.property.test.ts`
    - **Validates: Requirements 5.7, 5.8**

  - [x] 4.8 Implement `packages/gate/src/node-deps.ts` (fixture mode and Node `fetch`/clock only) and the real `packages/gate/src/cli.ts`
    - `node-deps.ts`: build `CoreDeps` with `fixtureMode` when `NECROPOLIS_FIXTURES=1` and a no-op `Cache`; the live cache arrives in task 7
    - `cli.ts`: `gate "<command line>"` (argument or stdin), `gate check <pypi|npm> <name>[@version]`, and `--json`. Block → message on stderr, exit 2. Allow → Notes on stderr, exit 0. Usage error on a manual subcommand → usage on stderr, exit 1. An internal error → Note, exit 0.
    - CLI acceptance tests in `cli.test.ts` run `runGate` or the CLI entry in-process in fixture mode with the clock set to the fixture `capturedAt`: `npm install request` blocks with successor `got` and its source, `pip install nose` blocks with successor `pytest` and its source, `npm install undici` allows, a chained `npm install left-pad && pip install flask` blocks, `gate check npm request` blocks, a bad ecosystem exits 1. No test issues a network request.
    - _Requirements: 5.9, 5.10, 5.11, 6.4, 6.5, 6.6, 6.8, 7.1, 7.3, 7.4, 8.9, 8.10_

- [x] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Wire `deps-gate` to the gate CLI
  - [x] 6.1 Add the `hook-check` subcommand in `packages/gate/src/hook-check.ts` and register it in `cli.ts`
    - Read the hook event JSON from stdin. Take the command line from `tool_input.command`; take the working directory from `tool_input.cwd`, or from the top-level `cwd` when `tool_input.cwd` is null or absent. Never pass the command line through a shell or an argv expansion.
    - Parse the whole string with `parseCommandLine` before loading anything else. When it returns no Install_Request and no Note, exit 0 at once, without importing the Core, the file cache or the network code (the hook fires for every shell call).
    - Otherwise run `runGate`. Block → `renderBlockMessage` on stderr, exit 2. Allow → Notes on stderr, exit 0. Any failure of the subcommand itself, including unparseable stdin or a failure while loading modules → Note, exit 0. `hook-check` never exits 1, because exit 1 does not block.
    - Tests in `hook-check.test.ts` spawn `node packages/gate/bin/gate.js hook-check` from the workspace root with `NECROPOLIS_FIXTURES=1` and a hook-event JSON on stdin (fields `hook_event_name`, `cwd`, `tool_name` `execute_bash`, `tool_input.command`, `tool_input.cwd`):
      - `npm install request` → exit 2 and stderr contains `got` and its source
      - absolute-path npm, `/usr/bin/npm install request` → exit 2
      - chained command, `cd app && npm install request` → exit 2
      - `pip install nose` → exit 2 and stderr contains `pytest`
      - `npm install undici` → exit 0
      - a non-install command such as `ls` → exit 0 with nothing on stderr
      - `tool_input.cwd` null with a valid top-level `cwd` → same verdict as with `tool_input.cwd` set
      - event without a command, malformed JSON on stdin, and an injected internal error → exit 0 with a Note
      - no case ever exits 1
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.7, 8.8_

  - [x] 6.2 Create `.kiro/hooks/deps-gate.json`
    - Content as in the design's "Hook Files" section: `version` `v1`, one hook named `deps-gate`, trigger `PreToolUse`, matcher `shell`, action type `command` with the command `node packages/gate/bin/gate.js hook-check`, timeout 15. The relative path resolves because the command runs with the workspace root as working directory. No `NECROPOLIS_FIXTURES` plumbing: the hook inherits the Kiro process environment.
    - Add a test that parses the file and asserts: name, trigger `PreToolUse`, matcher `shell`, action type `command`, the command string, timeout 15, and that the command references no `packages/mcp` path
    - Do not edit `.gitignore`; `.kiro` must stay tracked
    - After this task `npm install request` and `pip install nose` are blocked and `npm install undici` passes in a Kiro CLI v3 session
    - _Requirements: 8.1, 8.6, 8.9, 8.10_

  - [x] 6.3 Write the enforcement section of `docs/architecture.md`
    - Create `docs/architecture.md` if it does not exist. Describe the hook flow (hook → `gate hook-check` → Core), exit code 2 as the only blocking code, and the verified kiro-cli 3.8.1 behaviour: the hook loads only in the v3 engine, so scripted sessions use `--v3 --trust-workspace`, and a v2 session silently skips it.
    - State that enforcement in the Kiro IDE is NOT YET VERIFIED (A5). Add a short manual verification checklist for a person to run in the IDE: the hook loads, matcher `shell` matches, stdin carries `tool_input.command`, exit 2 blocks, exit 1 does not. Mark it as not yet run. This is documentation only; no task runs it.
    - State that no fallback agent hook exists. If the manual IDE check later fails, a Fallback_Hook (Requirement 8.12) is added then, and the document must say enforcement on that surface depends on the agent following the prompt (Requirement 8.13).
    - Mention the known gap: a hook process killed by the hook timeout cannot fail open from inside the gate, and the effect of a hook timeout on the tool call is not verified
    - _Requirements: 8.11, 8.12, 8.13_

- [x] 7. Live mode and file cache
  - [x] 7.1 Implement `packages/gate/src/file-cache.ts` exporting `makeFileCache(cacheDir?)`
    - One file per URL named `<sha256-hex(url)>.json` in `~/.cache/necropolis/` holding `{ url, storedAt, ttlMs, body }`; atomic write via temporary file and `rename`; entry valid for 24 hours by the injected clock; corrupt, missing or expired files are a miss
    - If the directory cannot be created, return a no-op cache and report that so the caller can add a Note
    - Unit tests in `file-cache.test.ts` with a temporary directory and a fake clock: hit within 24 h, miss at 24 h, corrupt file is a miss, unwritable directory falls back to the no-op cache, a partial `.tmp` file never shadows a valid entry
    - _Requirements: 6.1, 6.2, 6.3_

  - [x]* 7.2 Write property test for cache round-trip within the TTL
    - **Property 8: Cache round-trip within TTL**
    - Tag comment: `// Feature: mcp-gate, Property 8: Cache round-trip within TTL`
    - File: `packages/gate/src/file-cache.property.test.ts`
    - **Validates: Requirements 6.1, 6.2**

  - [x] 7.3 Add live mode to `node-deps.ts` and the `gate audit` subcommand
    - When `NECROPOLIS_FIXTURES` is not `1`: Node `fetch`, system clock and `makeFileCache()`; a cache Note when the directory is unusable. When it is `1`: no `FileCache` is created, read or written.
    - `gate audit <path>`: only `requirements.txt` or `package.json` file names; read the file, call Core `audit()`, print `renderMarkdown`; print the Core 150-package warning when present; a missing, unreadable or unsupported path → usage on stderr, exit 1
    - Tests in `cli.audit.test.ts` (fixture mode, the sample manifests in `fixtures/`) and `node-deps.test.ts` with an injected fake `fetch` proving: fixture mode never touches the cache directory, and live mode answers a repeated URL from the cache without a second fetch. No test reaches the network.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 7.2, 7.4, 7.5_

- [x] 8. `report-on-stop` hook
  - [x] 8.1 Implement `packages/gate/src/journal.ts` and the `journal-entry` subcommand in `cli.ts`  (first version; superseded by 8.3, which derives the entry from git)
    - The `Stop` event shape is NOT verified (A6), so this sub-task reads no field of the event. It still reads stdin, writes one entry in the design's "Journal Entry Format" with the ISO timestamp from the injected clock and `"unknown"` for the surface, spec/task, prompt, what was done and follow-up (Requirement 9.3), and always exits 0.
    - Create `docs/kiro-journal.md` with the title `# Kiro Journal` if missing; append only (`appendFile`); never write the raw event or any environment value. The journal path is a parameter so tests use a temporary directory.
    - Add an opt-in `--record-event <path>` flag that copies stdin to the given file, for the manual capture in 8.3. It is never used by the hook file.
    - Tests in `journal.test.ts`: append leaves earlier bytes unchanged, missing file gets the title line, every field is `unknown` for an arbitrary event, an environment variable set in the test never appears in the output, malformed stdin still appends an entry and exits 0
    - _Requirements: 9.2, 9.3, 9.4, 9.5, 9.7, 9.9_

  - [x] 8.2 Create `.kiro/hooks/report-on-stop.json`
    - Name `report-on-stop`, trigger `Stop`, action type `command` with `node packages/gate/bin/gate.js journal-entry`, timeout 10, exactly one hook entry. Same file format as the verified `deps-gate.json`; the `Stop` trigger was verified in 8.3.
    - Add a test that parses the file and asserts name, trigger, action type, command and the single-entry shape
    - Do not edit `.gitignore`. Create no fallback agent hook.
    - _Requirements: 9.1, 9.8_

  - [x] 8.3 Verify the `Stop` event, then derive the entry from verified facts only
    - Note: the git-based derivation described below (`git status`, `HEAD` comparison, completed-task titles) is superseded by 8.6. The verified `Stop` event facts (A6) still hold.
    - Done: a real `Stop` event was captured on kiro-cli 3.8.1 (one prompt, one turn, hook fired once) into `fixtures/hooks/stop-event.json`. It carries only `session_id`, `hook_event_name` and `cwd`: no prompt, tool list or surface field (A6 verified for the `Stop` command hook; Kiro IDE and `agent` hooks still unverified).
    - `journal.ts` reads only `session_id` (first 8 characters when it is plain, else `unknown`) and `cwd`. It derives the rest itself: ISO timestamp (injected clock), surface `kiro-cli` when `KIRO_SESSION_ID` or `KIRO_CHAT_LOG_FILE` is set (presence only, never the value) else `unknown`, changed files from `git status --porcelain=v1 -z` (no shell, 3 s timeout per call, at most 20 names of 120 characters, control characters stripped, Journal excluded), and tasks whose checkbox went `[ ]`→`[x]` versus `HEAD` in `.kiro/specs/*/tasks.md`. The prompt is not available and is omitted.
    - A turn with no changed file and no completed task appends nothing and creates no file; git failure appends nothing; the exit code is always 0. Known limitation: the tree is compared with the last commit, so earlier uncommitted changes reappear in later entries.
    - Git access is injectable (`GitRunner`). Tests in `journal.test.ts` use a temporary git repository (no network) and `fixtures/hooks/stop-event.json`.
    - One-time cleanup: `docs/kiro-journal.md` reset to its title line.
    - _Requirements: 9.2, 9.3, 9.6, 9.7, 9.8, 9.9, 9.10_

  - [x] 8.4 Harden git use in the `report-on-stop` hook (security fix)
    - Note: superseded by 8.6, which removes git execution from the hooks altogether.
    - Done: new `packages/gate/src/git.ts` is the only place that starts git (`runGit`: `--no-optional-locks -c core.fsmonitor=false -c core.hooksPath=/dev/null -c diff.external= -c core.pager=cat` before the subcommand, `spawn` without shell, environment `PATH` plus `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_TERMINAL_PROMPT=0`, 3 s per call, SIGKILL on expiry); `journal.ts` no longer calls `execFile`.
    - Done: `trustedGitCwd` runs git only when the event `cwd` resolves with `realpath` to the trusted root (`ctx.cwd`) or inside it; missing or non-string `cwd` means the trusted root; otherwise no git process, nothing appended, exit 0.
    - Tests in `git.test.ts` (hardening arguments and environment, hanging fake git killed on timeout) and `journal.test.ts` (sibling temp repo, `/`, `..` escape, escaping symlink start no git; a `core.fsmonitor` marker script does not run in the trusted workspace; hanging git still exits 0). The existing fixture-event test changed: a redacted, nonexistent event `cwd` now skips git instead of falling back to `ctx.cwd`.
    - _Requirements: 9.6, 9.9, 9.11_

  - [x] 8.5 Complete the git hardening (second security review)
    - Note: superseded by 8.6. The requirements 9.12 to 9.16 cited here no longer exist; Requirement 9.11 now forbids running git or any program.
    - In `packages/gate/src/git.ts` add `runGitResult(args, opts)`, which shares the spawn, environment, time limit and output cap of `runGit` and resolves with `{ code, stdout }` for any exit code of the child (it still rejects on a spawn error, a timeout or an output overflow). Implement `runGit` on top of it with unchanged behaviour for existing callers.
    - Add `untrustedGitConfigKeys(cwd)`, `isGitConfigTrusted(cwd)` and `hasGitDir(root)` to `git.ts`. The config listing runs `git config --local --name-only --get-regexp` with the deny pattern of Requirement 9.12 (clean/smudge/process filters, `diff.<name>.textconv` and `.command`, `core.sshCommand`, `core.alternateRefsCommand`, `include.path`, `includeIf.<condition>.path`) through the hardened helper, and every returned key is re-checked in code with a case-insensitive match. Exit code 1 with empty output means no key. Any other exit code, exit 1 with output, a timeout or an output overflow makes the configuration untrusted. `hasGitDir` finds a `.git` file or directory in the trusted root or a parent by file-system lookup, without starting git.
    - In `packages/gate/src/journal.ts` run the config check before any `git status` or `git show`, and add `--ignore-submodules=all` to the `git status` arguments. When the configuration is untrusted (including a failing or timed-out check), start no further git process, leave out the changed-file and task fields, and append one entry with the date and time, the Surface, the session id and the line "Git information skipped: the repository configuration is not trusted." (Requirement 9.16). A git executable that cannot be started (ENOENT), no `.git` anywhere up the tree, an unresolvable `cwd`, and a git call that fails after a clean listing all append nothing. Keep: append-only, at most one entry per `Stop` event, no environment value and no raw event in the Journal, and always exit 0.
    - Tests in `git.test.ts` and `journal.test.ts`, using temporary directories only (no network, no write outside the temporary directory):
      - a `filter.<name>.clean` command plus a `.gitattributes` rule on a modified file: the marker file the filter would create is absent, and the entry with the skip line is written
      - `diff.x.textconv`, `core.sshCommand`, an upper-case key variant (for example `filter.Evil.clean`), and `include.path` each make the configuration untrusted and append the skip entry
      - a submodule with changes: `git status` is invoked with `--ignore-submodules=all` (assert the argument vector through the injectable runner)
      - a config check that fails (non-zero exit with output) or times out (hanging fake git, killed) leads to the skip entry and exit 0
      - ENOENT (git not found) and a directory with no `.git` up the tree append nothing and create no Journal
      - a clean configuration still lists changed files and completed tasks as before, and `runGit` callers behave as before
    - Final verification: `npm test`, `npm run build` and `npx tsc --noEmit` pass in every workspace package (`packages/core`, `packages/gate`, `packages/mcp`, `packages/web`).
    - _Requirements: 9.6, 9.9, 9.11, 9.12, 9.13, 9.14, 9.15, 9.16_

  - [x] 8.6 Remove git execution from the hooks (third security review)
    - Step 1, delete git execution. Delete `packages/gate/src/git.ts`, `packages/gate/src/git.test.ts` and every caller (`journal.ts`, the `GitRunner` injection, `trustedGitCwd`, `untrustedGitConfigKeys`, `isGitConfigTrusted`, `hasGitDir`, `runGit`, `runGitResult`, and their tests). Search the non-test code of `packages/gate` and `packages/mcp` (including `bin/`) for `child_process` and `node:child_process`, static, `require` and dynamic `import()`. None may remain. If some other part of the Gate or the MCP server turns out to need a child process, stop and report it instead of keeping it. The `hook-check` path must spawn nothing.
    - Step 2, rewrite the journal derivation in `packages/gate/src/journal.ts` and two new modules, with `node:fs` and `node:path` only, no program run:
      - `head-reader.ts` exports `readHead(root)`: reads at most 256 bytes of `<root>/.git/HEAD` as plain text, first line only, no parent search. `ref: refs/heads/<name>` gives a branch (whole name matches `^[A-Za-z0-9._/-]{1,100}$`, no `..` segment). A line of exactly 40 or 64 lowercase hex characters gives a commit. A `.git` file with `gitdir: <path>` is followed only for a relative path with no `..` that resolves with `realpath` inside the trusted root to a regular `HEAD` file. A symlinked `.git` or `HEAD`, control characters, an over-long line, a missing or unreadable file all give `null` (written as "unknown"). It never throws.
      - `bounded-walk.ts` exports `walkChanged(root, sinceMs, opts)`: breadth-first over `readdirSync` with `withFileTypes`, no symlink followed or listed, names and mtimes only, never file content. Limits in one place: depth 8, 2000 directories, 20000 files, 5 s wall clock by the injected clock. Skip `.git`, `node_modules`, `dist`, `coverage`, `.cache` and the Journal file. On a limit, keep the files found and return `incomplete: true`; the entry then carries the line "File list incomplete: scan limit reached."
      - `journal.ts`: trusted root is `realpath(process.cwd())`; the event `cwd` is only compared with it (a missing or non-string `cwd` means the root; outside or unresolvable means append nothing). Window start is the last strictly parsed `## <ISO 8601>` heading in the Journal tail (at most 64 KiB, not later than the clock), else the injected clock minus 2 hours. The entry holds the timestamp, the Surface, the first 8 characters of a plain `session_id` (else "unknown"), the branch or commit, the changed spec task files (`.kiro/specs/<spec>/tasks.md`, at most 10 names of at most 80 characters), and at most 20 changed file names of at most 120 characters with "+N more". Control characters are stripped everywhere. The "completed task titles" line is dropped, because task progress cannot be compared without git. A turn with no changed file appends nothing and creates no Journal, also when a limit was reached. A missing `.git/HEAD` still gives an entry with "unknown". Append-only, no environment value and no raw event written, one entry per `Stop` event, the command always exits 0 within the 10-second hook timeout.
    - Step 3, tests (temporary directories built with `fs` writes only; no network):
      - Three hand-built repositories: `core.fsmonitor` pointing at a marker-creating script, a clean filter with a `.gitattributes` rule and a marker-creating filter script, and `extensions.worktreeConfig=true` with a `config.worktree` that sets a command-bearing key. Each holds a changed file. For each, run `journal-entry` (and `hook-check` for an install and a non-install command) with a spy on every export of `node:child_process` (`spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync`, `fork`) installed before the modules load. Assert an entry is produced, zero spy calls, and no marker file.
      - `packages/gate/src/no-child-process.test.ts`: a static test that fails when any non-test `.ts` or `.js` file under `packages/gate/src`, `packages/gate/bin`, `packages/mcp/src` or `packages/mcp/bin` refers to `child_process` in an import, `require` or dynamic `import()`. It names the `hook-check` module graph in its failure message and asserts that `git.ts` and `git.test.ts` do not exist.
      - `head-reader.test.ts`: branch, 40- and 64-hex commit, and hostile input giving `null`: control characters, a line over 256 bytes, uppercase hex, a 41-character id, a branch with a `..` segment or characters outside the pattern, a name over 100 characters, `gitdir:` with an absolute path, with `..`, resolving outside the root through a symlink, a symlinked `.git`, a symlinked `HEAD`; plus the valid relative `gitdir:` case.
      - `bounded-walk.test.ts`: depth limit, directory-count limit, file-count limit (stubbed `readdirSync`), the 5-second budget with a fake clock, a symlink loop, a symlink to a directory outside the root, a symlink to a file, each skipped directory, exclusion of the Journal, the mtime boundary (equal to the window start is not newer), and zero calls to file-content reads.
      - `journal.test.ts`: rewritten for the new derivation: idle turn, caps and control-character stripping, window start rules (valid heading, malformed heading, heading later than the clock, no heading), spec task files, append-only, `session_id` and `cwd` fallbacks, `cwd` outside the root, `fixtures/hooks/stop-event.json` as input, malformed stdin and a failing append exit 0.
    - Step 4, documentation: update `docs/architecture.md` (the `report-on-stop` section: no program is run, `.git/HEAD` read as text, bounded mtime walk, the limitation that files are chosen by modification time since the previous entry, and the same for the `deps-gate` path) and any sentence in `README.md` or other docs that describes the journal as derived from git. Do not edit `LICENSE` or `docs/provenance.md`.
    - Step 5, acceptance: `npm test`, `npm run build` and `npx tsc --noEmit` pass in every workspace package (`packages/core`, `packages/gate`, `packages/mcp`, `packages/web`). Do not write under `.kiro/settings/`. Do not commit.
    - _Requirements: 9.2, 9.3, 9.6, 9.9, 9.10, 9.11, 11.1, 11.2, 11.3, 11.6_

- [x] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. MCP server (droppable; delete this task and `packages/mcp` without affecting tasks 1–8)
  - [x]* 10.1 Scaffold `packages/mcp` and implement the `check_package` tool
    - Create `packages/mcp/package.json` (name `@necropolis/mcp`, dependencies `@necropolis/core` and `@modelcontextprotocol/sdk`, `bin: { "necropolis-mcp": "./bin/necropolis-mcp.js" }`), `tsconfig.json`, `vitest.config.ts`, the one-line shim `bin/necropolis-mcp.js`, and add `packages/mcp` to the root workspaces array
    - Add `@modelcontextprotocol/sdk` (MIT) to `docs/third-party.md`
    - `src/server.ts` creates `McpServer` and connects `StdioServerTransport`; logging goes to stderr only. `src/node-deps.ts` builds `CoreDeps` like the gate (fixture mode on `NECROPOLIS_FIXTURES=1`, otherwise Node `fetch`, clock and a small file cache copy). `src/errors.ts` maps failures to `isError` tool results.
    - `src/tools/check-package.ts`: the input and output schemas from the design, calling Core `checkPackage`, validating names and versions with the same rules as the gate, and printing Registry_Text and URLs under the gate's escaping rules. No scoring code.
    - Tests with the SDK linked in-memory transport in fixture mode: `request` → `wreck` with evidence and successor `got`; `undici` → `alive`; invalid ecosystem or name → tool error and the server keeps serving; one smoke test spawns `bin/necropolis-mcp.js` over real stdio in fixture mode and makes one `check_package` call
    - _Requirements: 10.1, 10.2, 10.4, 10.5, 10.6, 10.7, 11.1, 11.2, 11.3, 11.4_

  - [x]* 10.2 Implement the `audit_manifest` tool and register the server in `.kiro/settings/mcp.json`
    - `src/tools/audit-manifest.ts`: input `kind` plus exactly one of `content` or `path`; returns the Core `AuditResult` and the Core Markdown report; an unreadable `path` or invalid input → tool error, server keeps running
    - Create or update `.kiro/settings/mcp.json` to register `necropolis-mcp` with `command` and `args` only (`node` with `packages/mcp/bin/necropolis-mcp.js`, since workspace bins are not on `PATH`), no `env`, no secret, token or credential. Keep any server already registered there.
    - Registration done by the operator with `kiro-cli mcp add --name necropolis-mcp --scope workspace --command node --args packages/mcp/bin/necropolis-mcp.js` (the agent cannot write under `.kiro/settings/` because of the `kiro-scope` rule); the empty `env` key the command added was removed, so the file holds `command` and `args` only; the repository test passes and `kiro-cli mcp list` shows the server. End-to-end stdio proof (fixture mode, 2 Dec 2026): initialize, tools/list (`check_package`, `audit_manifest`), `check_package` npm `request` → `wreck` with successor `got`, `audit_manifest` of `fixtures/sample-package.json` → 6 alive, 2 adrift, 7 wreck, 4 contaminated.
    - Tests: in-memory transport audit of the sample manifest in `fixtures/` returns a result that validates against Core's `audit-schema.json` plus Markdown; both `content` and `path` forms work; neither or both given → tool error; a test that reads `.kiro/settings/mcp.json` and asserts it contains no `env`, `token`, `key` or `secret` field; a test that `packages/gate` source contains no import from `packages/mcp`
    - _Requirements: 10.3, 10.4, 10.6, 10.8, 10.9, 11.5, 11.7_

- [x] 11. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Task 10 is optional as a whole because the MCP server is droppable; its sub-tasks carry the `*`.
- Task 1 was completed by an external probe on 2 December 2026; its verified facts are in `requirements.md` and `design.md`. Unverified and tracked: the Kiro IDE (A5, documented in task 6.3, also for `Stop`) and `agent`-type hooks. The `Stop` command hook is verified on kiro-cli 3.8.1 (A6, task 8.3). The IDE checklist needs a live Kiro session run by a person.
- Tests never issue live network requests. Task 3.2 is the only step that needs the network, and only to capture the `undici` fixtures. The one `Stop` event was captured once, on kiro-cli 3.8.1, into `fixtures/hooks/stop-event.json`.
- Do not edit `LICENSE` or `docs/provenance.md`. Do not add `.kiro` or any subfolder to `.gitignore`.
- Keep out of scope what Requirement 11.7 lists: no `suggest_successor` tool, no custom agent, no file-save hook, no GitHub API call, no other ecosystem, no lock-file parsing.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["2.1", "3.1", "3.2"] },
    { "id": 1, "tasks": ["2.2", "4.1"] },
    { "id": 2, "tasks": ["2.3", "2.4", "2.5", "2.6", "4.2"] },
    { "id": 3, "tasks": ["4.3", "4.4", "4.5", "4.6"] },
    { "id": 4, "tasks": ["4.7", "4.8"] },
    { "id": 5, "tasks": ["5"] },
    { "id": 6, "tasks": ["6.1"] },
    { "id": 7, "tasks": ["6.2", "6.3", "7.1"] },
    { "id": 8, "tasks": ["7.2", "7.3"] },
    { "id": 9, "tasks": ["8.1"] },
    { "id": 10, "tasks": ["8.2"] },
    { "id": 11, "tasks": ["8.3"] },
    { "id": 12, "tasks": ["8.5"] },
    { "id": 13, "tasks": ["8.6"] },
    { "id": 14, "tasks": ["9"] },
    { "id": 15, "tasks": ["10.1"] },
    { "id": 16, "tasks": ["10.2"] },
    { "id": 17, "tasks": ["11"] }
  ]
}
```

