# Requirements Document

Accepted by the owner on 2 December 2026 with rulings 1–5.

## Introduction

The `mcp-gate` feature keeps a dead package out of a project at install time. It has four parts, in priority order:

1. The `gate` CLI (`packages/gate`, Node). It receives a shell command line, extracts the packages that an install command names, asks the Core engine about each package, and returns a verdict `allow` or `block` with evidence and a suggested successor.
2. The Kiro hook `deps-gate` (Pre Tool Use). It calls the `gate` CLI before the agent's shell tool runs an install command. It works without the MCP server.
3. The Kiro hook `report-on-stop` (`Stop` command hook). It appends a journal entry to `docs/kiro-journal.md` for each turn that changed a file.
4. The MCP server `necropolis-mcp` (`packages/mcp`). It is a thin wrapper over the same engine and can be dropped without affecting parts 1 to 3.

This spec reuses the engine from the `core-analysis` spec: `audit()`, scoring, evidence items, successors from `data/successors.json`, fixture mode, caching interfaces and URL validation (core-analysis Requirement 10). It adds no new scoring rules and no new states. If `audit()` does not expose a single-package entry point, the design decides how the gate calls the Core; the gate does not duplicate scoring.

The owner accepted on 2 December 2026 that the Gate fails open on state `unknown` and on an internal error, as Requirement 4 states.

### Hook contract: verified and unverified

The hook-contract spike (task 1) was answered by an external probe on 2 December 2026 with kiro-cli 3.8.1. Requirements 8 and 9 are written against the facts below.

Verified in the probe (`kiro-cli`, engine v3):

- A1: The hook file is `.kiro/hooks/deps-gate.json`, in the form `{"version":"v1","hooks":[{"name":"deps-gate","description":"…","trigger":"PreToolUse","matcher":"shell","action":{"type":"command","command":"…"},"timeout":15}]}`. The command runs with the workspace root as working directory, so `node packages/gate/bin/gate.js hook-check` resolves.
- A2: Standard input carries one JSON object with `session_id`, `hook_event_name` (`"PreToolUse"`), `cwd`, `tool_name` (`"execute_bash"`), `tool_input.command` (the command line) and `tool_input.cwd`. The value of `tool_input.cwd` may be null; the Gate then uses the top-level `cwd`. The environment carries `KIRO_SESSION_ID` and `KIRO_CHAT_LOG_FILE`. The hook fires for every shell call, so the Gate must exit 0 quickly for any command that is not an install.
- A3: The `matcher` value `shell` matches the shell tool `execute_bash`.
- A4: Only exit code 2 blocks the tool call. Exit code 1 does NOT block (the Kiro documentation says otherwise and is wrong for kiro-cli 3.8.1). Exit code 0 allows the call. On exit code 2 the agent receives the hook's standard error verbatim.
- A7: Hooks load only in the v3 engine. A scripted session needs `--v3` and `--trust-workspace`; otherwise the hook is silently skipped and the install runs. `--trust-all-tools` does not bypass the hook.
- A8: The agent may call an absolute path (for example `/path/to/bin/npm install undici`) and may chain commands (`a && b`), so the Gate parses the whole string and does not anchor the match at its start.
- A9: The wording of standard error steers the agent's next step. A block message that names exactly one successor and ends with "Install <successor> instead." led the agent to install that successor.

NOT verified:

- A5: Behaviour of the hook in the Kiro IDE. Task 1 keeps this check open.
- A6 (agent-type hooks, and the `Stop` command hook in the Kiro IDE): not verified. No fallback agent hook is created until A5 is checked and fails.

Verified for the `Stop` command hook on kiro-cli 3.8.1 (v3 engine), by a recorded event (`fixtures/hooks/stop-event.json`, captured 2 December 2026):

- A6: Standard input carries one JSON object with exactly three fields: `session_id`, `hook_event_name` (`"Stop"`) and `cwd`. It carries no prompt, no tool list, no summary and no surface field. In the recorded session (one prompt, one turn) the hook fired once. The hook environment was verified to carry `KIRO_SESSION_ID` and `KIRO_CHAT_LOG_FILE` for `PreToolUse` (A2); their presence for `Stop` is not verified. Consequences for Requirement 9: the prompt is not available and the Journal does not record it; the Report_Hook derives what it records from the file system (the branch or commit read as plain text from `.git/HEAD`, and the files whose modification time is newer than the previous Journal entry) and from the fields above. No hook runs git or any other program (Requirement 9.11).

## Glossary

- **Core**: The `packages/core` engine defined by the `core-analysis` spec. It runs in Node and in the browser, with `fetch`, clock and cache injected.
- **Gate**: The `packages/gate` Node CLI, invoked as `gate`.
- **Command_Parser**: The Gate module that turns a shell command line into a list of Install_Requests. It parses text only.
- **Install_Request**: One package named by an install command: ecosystem (`pypi` or `npm`), name, and an optional exact version.
- **Install_Command**: A command segment whose command word, or the last path component of its command word (for example `/path/to/bin/npm`), is followed by `pip install`, `uv add`, `npm install`, `npm i`, `pnpm add` or `yarn add` as applicable.
- **Command_Segment**: A part of a command line separated from its neighbours by `&&`, `||`, `;`, `|` or a newline outside quotes.
- **Verdict**: The Gate result for a command line or a package: `allow` or `block`.
- **Blocked_Package**: A package whose Core state is `wreck` (confirmed by an explicit registry signal, or presumed after 48 months of silence) or whose `contaminated` flag is set.
- **Note**: A plain-text line printed by the Gate that explains something that was skipped, not checked or failed open.
- **Fail_Open**: Returning `allow` for a package or command whose status cannot be established, together with a Note.
- **Fixture_Mode**: Operation with `NECROPOLIS_FIXTURES=1`, where the Gate and the MCP_Server serve all registry responses from `fixtures/` and issue no network request.
- **File_Cache**: The Node implementation of the Core `Cache` interface that stores responses in `~/.cache/necropolis/` with a 24-hour TTL.
- **Deps_Gate_Hook**: The Kiro hook `deps-gate`, file `.kiro/hooks/deps-gate.json`.
- **Fallback_Hook**: The agent-type hook that instructs the agent to run the Gate before an install command (Requirement 8).
- **Report_Hook**: The Kiro hook `report-on-stop`, file `.kiro/hooks/report-on-stop.json`.
- **Journal**: The file `docs/kiro-journal.md`.
- **Trusted_Root**: The directory the hook process runs in. It is the only directory the Report_Hook reads from or lists.
- **Session_Window**: The time span from the timestamp of the last Journal entry (or, without one, a look-back of 2 hours before the injected clock) to the injected clock.
- **Bounded_Walk**: The file-system walk of Requirement 9.11 that lists files modified in the Session_Window, with limits on depth, directories, files and time, and without following symlinks.
- **MCP_Server**: The `necropolis-mcp` stdio server in `packages/mcp`, built with `@modelcontextprotocol/sdk`.
- **Surface**: The Kiro environment that ran the agent turn, as far as the hook can establish it: `kiro-cli` when `KIRO_SESSION_ID` or `KIRO_CHAT_LOG_FILE` is set in the hook environment (only their presence is read, never their values), otherwise `unknown`. `Stop` is verified on kiro-cli 3.8.1 only.
- **Safe_URL_Helper**: The Core helper `safeRegistryUrl` from core-analysis Requirement 10.
- **Registry_Text**: Any text that originates from a registry, from OSV.dev or from `data/successors.json`, such as a deprecation message, a yank reason or a package name returned by a registry.

## Requirements

### Requirement 1: Extract Packages from a Command Line

**User Story:** As a developer using an AI agent, I want the Gate to find the packages named in an install command, so that each one can be checked before it is installed.

#### Acceptance Criteria

1. WHEN a command line contains an Install_Command, THE Command_Parser SHALL return one Install_Request for each package argument of that command, in the order of appearance.
2. WHEN a command line contains several Command_Segments, THE Command_Parser SHALL parse each Command_Segment independently and return the Install_Requests of every Install_Command found.
3. WHEN a `pip install` or `uv add` package argument has the form `name`, `name==version` or `name[extras]==version`, THE Command_Parser SHALL return an Install_Request for ecosystem `pypi` with the PEP 503 normalised name, and with the version only for an exact `==` pin.
4. WHEN a `pip install` or `uv add` package argument carries a specifier other than `==`, THE Command_Parser SHALL return an Install_Request for ecosystem `pypi` with the normalised name and no version.
5. WHEN an `npm install`, `npm i`, `pnpm add` or `yarn add` package argument has the form `name`, `name@version`, `@scope/name` or `@scope/name@version`, THE Command_Parser SHALL return an Install_Request for ecosystem `npm` with the name, and with the version only when the version is an exact semver string.
6. WHEN an npm-ecosystem package argument carries a dist-tag or a range as its version (for example `@latest` or `@^4`), THE Command_Parser SHALL return the Install_Request with no version.
7. WHEN a command line argument begins with `-`, THE Command_Parser SHALL skip the argument as a flag, and SHALL skip the following argument when the flag takes a value (`-r`, `-c`, `-e`, `--requirement`, `--constraint`, `--index-url`, `--extra-index-url`, `--registry`, `--prefix`, `-C`, `--cwd`).
8. WHEN a package argument is a local path, a `file:` or `link:` reference, a VCS reference, an archive filename, or a URL, THE Command_Parser SHALL skip the argument and record a Note that names the skipped argument and the reason.
9. WHEN a `-r <file>` or `--requirement <file>` flag is present, THE Command_Parser SHALL record a Note that the file is not inspected and that `gate audit <manifest path>` can check it.
10. WHEN an Install_Command names no package (for example `npm install` alone), THE Command_Parser SHALL return no Install_Request and no Note.
11. WHEN an argument contains command substitution (`$(`, a backtick) or a variable expansion (`$`), THE Command_Parser SHALL skip the argument and record a Note that the argument was not resolved.
12. THE Command_Parser SHALL handle single-quoted and double-quoted arguments by removing the quotes and keeping the quoted text as one argument.
13. THE Command_Parser SHALL treat the command line only as text, and THE Gate SHALL NOT execute, evaluate or pass to a shell any part of it.
14. WHEN given arbitrary text, THE Command_Parser SHALL return a result without throwing an exception.
15. FOR ALL generated pip, uv, npm, pnpm and yarn install command lines built from a list of valid packages, flags and optional extra Command_Segments, THE Command_Parser SHALL return exactly the packages named in the command line, with no omitted and no added Install_Request (completeness and soundness property, verified by a property-based test with fast-check).
16. FOR ALL generated command lines that contain no Install_Command, THE Command_Parser SHALL return no Install_Request.

### Requirement 2: Validate Package Names

**User Story:** As a developer, I want every extracted name checked against the ecosystem naming rules, so that a hostile command line cannot shape a registry request.

#### Acceptance Criteria

1. WHEN an Install_Request has ecosystem `pypi`, THE Gate SHALL accept the name only when it conforms to the PEP 508 and PEP 503 package naming rules (letters, digits, `.`, `_` and `-`, beginning and ending with a letter or digit).
2. WHEN an Install_Request has ecosystem `npm`, THE Gate SHALL accept the name only when it conforms to the npm package naming rules (at most 214 characters, lowercase, URL-safe characters, optional `@scope/` prefix).
3. IF a name fails validation, THEN THE Gate SHALL issue no registry request for that name, record a Note that states the rejected name as plain text, and Fail_Open for that Install_Request.
4. IF a version fails validation as an exact version of the ecosystem, THEN THE Gate SHALL discard the version, check the package by name only, and record a Note.
5. FOR ALL strings, THE Gate SHALL place a name in a registry request URL only after the name has passed validation and has been percent-encoded where the registry URL format requires it.

### Requirement 3: Gate Verdict

**User Story:** As a developer, I want the Gate to block a dead or contaminated package and to let every other package through, so that the agent is stopped only on evidence.

#### Acceptance Criteria

1. WHEN the Gate receives a command line, THE Gate SHALL request from the Core the state, the `contaminated` flag, the evidence items and the successor of each valid Install_Request.
2. WHEN at least one Install_Request is a Blocked_Package, THE Gate SHALL return the Verdict `block` for the command line.
3. WHEN the Core state of a package is `wreck`, whether confirmed by an explicit registry signal or presumed after 48 months of silence, THE Gate SHALL treat the package as a Blocked_Package.
4. WHEN the `contaminated` flag of a package is set, THE Gate SHALL treat the package as a Blocked_Package.
5. WHEN every Install_Request has state `alive` or `adrift` and no `contaminated` flag, THE Gate SHALL return the Verdict `allow`.
6. WHEN a package has no pinned version, THE Gate SHALL skip the vulnerability check for that package, as core-analysis Requirement 5.4 defines, and SHALL record a Note that the package was not checked for vulnerabilities.
7. THE Gate SHALL apply the thresholds of the Core configuration object and SHALL NOT define any age threshold of its own.
8. WHEN a command line contains no Install_Request, THE Gate SHALL return the Verdict `allow` and print nothing on standard error.

### Requirement 4: Fail Open

**User Story:** As a developer, I want a registry outage to leave my work unblocked, so that the gate never stops an install on missing information.

#### Acceptance Criteria

1. IF the Core returns state `unknown` for a package, THEN THE Gate SHALL Fail_Open for that package and record a Note with the label "no signal" and the failure evidence from the Core.
2. IF a registry request fails, times out or returns a malformed response, THEN THE Gate SHALL Fail_Open for the affected package and SHALL continue checking the other packages.
3. IF the Gate raises an internal error, THEN THE Gate SHALL print a Note that states the error message, return the Verdict `allow` and exit with code 0.
4. WHEN a Fail_Open applies to a package and another package in the same command line is a Blocked_Package, THE Gate SHALL still return the Verdict `block`.

### Requirement 5: Gate Output

**User Story:** As an agent and as a developer, I want the block message to show the evidence and a successor with its source, so that I can act on it and verify it.

#### Acceptance Criteria

1. WHEN the Verdict is `block`, THE Gate SHALL print, for each Blocked_Package, the package name, the version when given, the Core state with its label ("presumed lost" for age alone, "no signal" for unknown), and every evidence item as a fact, a source URL and an observed-at time.
2. WHEN a Blocked_Package has a successor in `data/successors.json`, THE Gate SHALL print the successor name and the successor source URL, marked as a suggestion from a cited source.
3. WHEN a Blocked_Package is contaminated, THE Gate SHALL print the number of advisories, the contamination ring count, and the advisory identifiers.
4. WHEN the Verdict is `block`, THE Gate SHALL print, for every Blocked_Package that has a successor, its own successor line (Requirement 5.2), and SHALL end the message with one sentence "Install <successor> instead." for each Blocked_Package that has a successor, in command-line order, where <successor> is that package's successor name. WHEN exactly one package is blocked, the message therefore names exactly one successor and ends with "Install <successor> instead." (owner ruling of 2 December 2026).
5. WHEN the Verdict is `block` and no Blocked_Package has a successor, THE Gate SHALL end the message by asking the agent to leave the package uninstalled, to tell the user the evidence, and to propose that the user choose an alternative. WHEN some but not all Blocked_Packages have a successor, THE Gate SHALL print one "Install <successor> instead." sentence per Blocked_Package that has one, followed by the leave-uninstalled sentence naming each Blocked_Package without a successor.
6. THE Gate SHALL use the word "dead" for a package only when the evidence contains an explicit registry signal (npm `deprecated`, PyPI `yanked`, classifier `Development Status :: 7 - Inactive`, or an archived repository), and SHALL describe age alone as "silent since <year>" or "presumed lost".
7. THE Gate SHALL print Registry_Text as plain text, with control characters removed and each line limited to a bounded length defined in the design.
8. THE Gate SHALL print a URL only when the Core has accepted the URL through the Safe_URL_Helper, and SHALL replace any other URL with the text "(link withheld)".
9. THE Gate SHALL write the block message to standard error and the structured result to standard output when run with `--json`.
10. THE Gate SHALL exit with code 0 for the Verdict `allow` and code 2 for the Verdict `block`, and SHALL exit with code 1 only for a usage error of a manual subcommand.
11. WHEN the Verdict is `allow` and Notes exist, THE Gate SHALL print the Notes to standard error and exit with code 0.

### Requirement 6: Cache and Fixture Mode

**User Story:** As a presenter, I want the Gate to be fast on repeat and to work offline, so that the demo is repeatable.

#### Acceptance Criteria

1. THE Gate SHALL provide the Core with a File_Cache that stores each registry response under `~/.cache/necropolis/` and treats an entry as valid for 24 hours from the time of storage.
2. WHEN the File_Cache holds a valid entry for a registry URL, THE Gate SHALL answer from the entry and issue no network request for that URL.
3. IF the File_Cache directory cannot be created, read or written, THEN THE Gate SHALL continue without cache and record a Note.
4. THE Gate SHALL provide the Core with the Node `fetch`, the system clock and the File_Cache by injection, and THE Core SHALL contain no Node-only API.
5. WHILE the environment variable `NECROPOLIS_FIXTURES` equals `1`, THE Gate SHALL serve all registry responses from `fixtures/`, SHALL issue no network request, and SHALL NOT read or write the File_Cache.
6. IF Fixture_Mode has no recorded response for a requested URL, THEN THE Gate SHALL treat the package as state `unknown` and Fail_Open with a Note that names the missing URL.
7. THE fixture suite SHALL contain recorded responses for the npm package `undici`, so that the demo case `npm install undici` returns `allow` offline.
8. THE tests of the Gate SHALL use only fixtures, and SHALL fail with a message that names the URL when a test would issue a network request.

### Requirement 7: Manual Subcommands

**User Story:** As a developer, I want to run the Gate by hand, so that I can check one package or a whole manifest without an agent.

#### Acceptance Criteria

1. WHEN the user runs `gate check <ecosystem> <name>[@version]` with ecosystem `pypi` or `npm`, THE Gate SHALL check that one package and print the Verdict, the evidence and the successor in the format of Requirement 5.
2. WHEN the user runs `gate audit <manifest path>` for a file named `requirements.txt` or `package.json`, THE Gate SHALL read the file, call the Core `audit()` and print the audit result as the Core Markdown report.
3. WHEN the user runs `gate` with a shell command line as the argument or on standard input, THE Gate SHALL treat the text as an untrusted command line and apply Requirements 1 to 5.
4. IF the ecosystem is not `pypi` or `npm`, or the manifest path is missing, unreadable or not a supported manifest name, THEN THE Gate SHALL print a usage message to standard error and exit with code 1.
5. WHEN the manifest path of `gate audit` holds more than 150 packages, THE Gate SHALL print the Core warning that lists the omitted count.

### Requirement 8: Deps_Gate_Hook

**User Story:** As a developer coding with an AI agent, I want a hook that stops the agent from installing a dead package, so that the check happens without my action.

#### Acceptance Criteria

1. THE repository SHALL contain `.kiro/hooks/deps-gate.json` with the name `deps-gate`, trigger `PreToolUse`, action type `command`, the matcher `shell` (verified under A3), the command `node packages/gate/bin/gate.js hook-check` and a timeout of 15 seconds.
2. WHEN the agent calls the shell tool, THE Deps_Gate_Hook SHALL pass the hook input to the Gate as data on standard input, and the Gate SHALL read the command line from `tool_input.command`.
3. WHEN the Gate returns the Verdict `block`, THE Deps_Gate_Hook SHALL exit with code 2 and write the Gate block message to standard error, so that the tool call is stopped and the agent receives the evidence and the successor.
4. WHEN the Gate returns the Verdict `allow`, THE Deps_Gate_Hook SHALL exit with code 0 and let the tool call run.
5. IF the Gate is not installed, cannot be started, or exceeds the hook timeout, THEN THE Deps_Gate_Hook SHALL exit with code 0 (Fail_Open) and print a Note.
6. THE Deps_Gate_Hook SHALL work without the MCP_Server being registered or running.
7. WHEN the tool input has no command line in the verified field, THE Deps_Gate_Hook SHALL exit with code 0.
8. WHEN `NECROPOLIS_FIXTURES=1` is set in the environment of the agent session, THE Deps_Gate_Hook SHALL pass the setting to the Gate.
9. WHEN the agent runs `npm install request` or `pip install nose` in Kiro, THE Deps_Gate_Hook SHALL block the call, and the message SHALL contain the evidence and the successor (`got` for `request`, `pytest` for `nose`) with their sources.
10. WHEN the agent runs `npm install undici` in Kiro, THE Deps_Gate_Hook SHALL let the call run.
11. WHEN the first implementation task has checked assumption A5 in the Kiro IDE, THE team SHALL record the observed IDE behaviour and per-surface differences in the Journal and update the Introduction to match.
12. IF the A5 check fails for the IDE, THEN THE repository SHALL provide a Fallback_Hook (not created before that check fails): `.kiro/hooks/deps-gate-agent.json` with action type `agent` and a static prompt that instructs the agent to run `gate` on the install command before it runs the install command, to stop on exit code 2, to tell the user the evidence, and to propose the successor.
13. WHERE the Fallback_Hook is in use for a surface, THE documentation in `docs/architecture.md` SHALL state that the enforcement on that surface depends on the agent following the prompt, and is not a hard block.

### Requirement 9: Report_Hook

**User Story:** As the project owner, I want each agent turn that changed the project recorded in the Journal, so that the work with Kiro is documented.

#### Acceptance Criteria

1. THE repository SHALL contain `.kiro/hooks/report-on-stop.json` with the name `report-on-stop`, trigger `Stop`, and an action that appends an entry to the Journal.
2. WHEN the agent ends its turn and at least one file in the Trusted_Root has a modification time within the Session_Window (apart from the Journal), THE Report_Hook SHALL append one entry to `docs/kiro-journal.md` that begins with a heading line `## <ISO 8601 timestamp>` (injected clock) and contains the Surface, the first 8 characters of the session id, the branch or commit read as Requirement 9.11 states, the spec task files that changed, and the names of the changed files.
3. WHEN the Surface, the session id, the branch or commit, or the changed spec task files cannot be determined, THE Report_Hook SHALL write "unknown" in that field. The session id is `unknown` unless it consists only of letters, digits, `_` and `-`.
4. THE Report_Hook SHALL append to the Journal and SHALL NOT modify or delete earlier entries.
5. IF the Journal does not exist, THEN THE Report_Hook SHALL create `docs/kiro-journal.md` with a title line and then append the entry.
6. WHEN the agent turn ended with no file changed in the Session_Window (apart from the Journal), THE Report_Hook SHALL append nothing and SHALL NOT create the Journal. IF the directory is not a git repository or `.git/HEAD` is unreadable, THEN THE Report_Hook SHALL still append an entry when a changed file exists, with the branch or commit written as "unknown".
7. THE Report_Hook SHALL NOT write any secret, token, environment variable value or the raw event into the Journal. It reads from the environment only whether `KIRO_SESSION_ID` or `KIRO_CHAT_LOG_FILE` is set.
8. THE Report_Hook SHALL append at most one entry per `Stop` event, and `Stop` fired once for the one turn of the recorded kiro-cli 3.8.1 session (A6). The prompt is not part of the `Stop` event and is not recorded.
9. THE Report_Hook SHALL read only the `Stop` fields `session_id` and `cwd`. It SHALL run no program (Requirement 9.11), SHALL finish within the hook timeout of 10 seconds, SHALL list at most 20 file names of at most 120 characters each (with "+N more" for the rest) and at most 10 spec names of at most 80 characters, SHALL strip control characters from every name, and SHALL always exit 0.
10. THE Report_Hook selects files by modification time since the previous Journal entry, not by comparison with a commit, so a file that another process or the user changed in the Session_Window appears in the entry, and a change made before the previous entry does not. This limitation is documented in `design.md`.
11. THE hooks of this repository (Deps_Gate_Hook and Report_Hook) and the code they run SHALL NOT execute git or any repository-configured command, because a repository can carry configuration that makes git run a program (for example `core.fsmonitor`, clean, smudge and process filters, `diff.<name>.textconv`, `core.sshCommand`, `core.hooksPath`, submodule and worktree configuration). The following sub-statements define this requirement:
    - 9.11.1. THE source files of `packages/gate/src` and `packages/mcp/src` that are not test files SHALL NOT import, require or use `child_process` or `node:child_process`, directly or through a dynamic import. This covers the Deps_Gate_Hook path (`hook-check`), which spawns no process. THE file `packages/gate/src/git.ts` and its tests SHALL NOT exist. If another part of the Gate or the MCP_Server needed a child process, that need is out of scope of this spec; this spec requires that there be none.
    - 9.11.2. THE Report_Hook SHALL obtain the content of a Journal entry only by reading files and directory metadata, and SHALL run no program. The trusted root is the directory the hook process runs in. The `cwd` of the event is only compared with the trusted root (resolved with `realpath`), and SHALL NOT be used to read a file, list a directory or run anything. A missing or non-string `cwd` SHALL mean the trusted root. IF the `cwd` resolves outside the trusted root or cannot be resolved, THEN THE Report_Hook SHALL append nothing and exit with code 0.
    - 9.11.3. THE Report_Hook SHALL determine the branch or commit as follows. It SHALL read at most 256 bytes of the file `.git/HEAD` in the trusted root, as plain text, and use only the first line, with no search in parent directories. WHEN the line has the form `ref: refs/heads/<name>`, the Report_Hook SHALL record `<name>` as the branch. WHEN the line is a detached identifier of exactly 40 or exactly 64 lowercase hexadecimal characters, the Report_Hook SHALL record the identifier as the commit. The Report_Hook SHALL write a branch name only when the whole name matches `^[A-Za-z0-9._/-]{1,100}$` and has no `..` segment, and SHALL write "unknown" for any other content, for control characters, for an over-long line and for a missing or unreadable file. WHEN `.git` is a file whose first line is `gitdir: <path>`, the Report_Hook SHALL follow it only when `<path>` is relative, contains no `..` segment, resolves with `realpath` to a location inside the trusted root, and the target is a regular `HEAD` file; otherwise it SHALL write "unknown". THE Report_Hook SHALL inspect `.git` and `HEAD` without following a symlink that leaves the trusted root, and SHALL write "unknown" when `.git` or `HEAD` is such a symlink.
    - 9.11.4. THE Report_Hook SHALL determine the files changed during the session as the files of the trusted root whose modification time is newer than the Session_Window start. The Session_Window start is the timestamp of the last entry of the Journal (the last heading line of the form `## <ISO 8601 timestamp>` that parses strictly and is not later than the injected clock), or, for the first entry or when no such timestamp exists, the injected clock minus a fixed look-back of 2 hours.
    - 9.11.5. THE Report_Hook SHALL find these files with one Bounded_Walk of the trusted root that: stops at a maximum depth of 8 directory levels, at a maximum of 2000 directories visited and at a maximum of 20000 files visited; skips the directories `.git`, `node_modules`, `dist`, `coverage` and `.cache` and skips the Journal file itself; does not follow symbolic links (it neither lists a linked directory nor reads a linked file, so a symlink loop and a symlink that points outside the trusted root are not entered); reads names and modification times only, never file content; and ends within a wall-clock budget of 5 seconds, well under the hook timeout of 10 seconds. WHEN a limit is reached, THE Report_Hook SHALL stop the walk, keep the files found so far, and add to the entry the line "File list incomplete: scan limit reached."
    - 9.11.6. THE Report_Hook SHALL list at most 20 changed file names of at most 120 characters each, with "+N more" for the rest, SHALL strip control characters from every name, and SHALL cut a longer name to the length cap.
    - 9.11.7. Task progress cannot be compared with the last commit without git. THE Report_Hook SHALL therefore record task progress only as the list of spec task files, `.kiro/specs/<spec>/tasks.md`, that belong to the changed files of 9.11.4 (at most 10 spec names of at most 80 characters each, control characters stripped), and SHALL NOT record the titles of completed tasks.
    - 9.11.8. WHEN the Bounded_Walk finds no changed file, THE Report_Hook SHALL append nothing (Requirement 9.6), also when a scan limit was reached.
    - 9.11.9. FOR EACH of three temporary repositories, one configured with `core.fsmonitor` that points at a script which would create a marker file, one with a clean filter and a `.gitattributes` file that applies it, and one with `extensions.worktreeConfig=true` and a `config.worktree` file that sets a command-bearing key, THE tests SHALL show that the Report_Hook produces a Journal entry, that no child process is started (a spy on every export of `node:child_process`: `spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync` and `fork`, records zero calls), and that the marker files do not exist.
    - 9.11.10. THE tests SHALL include a static test that fails when a non-test source file in `packages/gate/src` or `packages/mcp/src` refers to `child_process`, a test of the `.git/HEAD` reader with hostile content (control characters, very long lines, path traversal and absolute paths in `gitdir:`, a symlinked `.git` and a symlinked `HEAD`), and tests of the Bounded_Walk for the depth limit, the directory-count limit, the file-count limit, a symlink loop, a symlink that points outside the trusted root, the skipped directories, and the exclusion of the Journal file.

### Requirement 10: MCP_Server (droppable)

**User Story:** As a developer using an MCP-capable client, I want Necropolis as MCP tools, so that an agent can check a package before choosing it.

#### Acceptance Criteria

1. WHERE the MCP_Server is included, THE MCP_Server SHALL run in `packages/mcp` on the official `@modelcontextprotocol/sdk` with the stdio transport.
2. WHERE the MCP_Server is included, THE MCP_Server SHALL expose the tool `check_package` with the input `ecosystem` (`pypi` or `npm`), `name` and an optional `version`, and SHALL return the state, the `contaminated` flag, the evidence items and the successor from the Core.
3. WHERE the MCP_Server is included, THE MCP_Server SHALL expose the tool `audit_manifest` with the input `kind` (`requirements.txt` or `package.json`) and either `content` or `path`, and SHALL return the Core audit result and the Core Markdown report.
4. WHERE the MCP_Server is included, THE MCP_Server SHALL call the same Core engine as the Gate, with the Node `fetch`, the system clock and the File_Cache injected, and SHALL NOT implement any scoring.
5. WHERE the MCP_Server is included, THE MCP_Server SHALL validate names and versions under Requirement 2 and print Registry_Text and URLs under Requirement 5.7 and 5.8.
6. IF the input of a tool is invalid, or `path` is unreadable, THEN THE MCP_Server SHALL return a tool error result with a plain-text message and SHALL NOT terminate.
7. WHERE the MCP_Server is included, THE MCP_Server SHALL switch to Fixture_Mode when `NECROPOLIS_FIXTURES=1`.
8. WHERE the MCP_Server is included, THE file `.kiro/settings/mcp.json` SHALL register `necropolis-mcp` with a command and arguments only, and SHALL contain no secret, token or credential.
9. THE removal of the MCP_Server SHALL leave the Gate, the Deps_Gate_Hook and the Report_Hook working unchanged.

### Requirement 11: Repository and Licence Constraints

**User Story:** As the project owner, I want the new code to follow the repository rules, so that the project stays releasable.

#### Acceptance Criteria

1. THE new source files in `packages/gate` and `packages/mcp` SHALL begin with the header `// SPDX-License-Identifier: AGPL-3.0-only`.
2. THE Gate and the MCP_Server SHALL import from `packages/core` and the Core SHALL NOT import from the Gate or the MCP_Server.
3. THE tests SHALL sit next to the code as `*.test.ts` and SHALL use Vitest and fast-check.
4. THE new runtime and development dependencies SHALL be licensed MIT, ISC, BSD or Apache-2.0 and SHALL be listed in `docs/third-party.md`.
5. THE repository SHALL contain no secret, and `.gitignore` SHALL NOT list `.kiro` or any subfolder of `.kiro`.
6. THE implementation SHALL NOT modify `LICENSE` or `docs/provenance.md`.
7. THE implementation SHALL NOT add a tool `suggest_successor`, a custom agent, a file-save hook, a GitHub API call, an ecosystem other than `pypi` and `npm`, or lock-file parsing.
