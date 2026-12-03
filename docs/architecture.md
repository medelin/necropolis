# Architecture

Necropolis is one engine with three hosts. Every state it reports comes with evidence (fact, source URL, observed-at time). The word "dead" appears only for an explicit registry signal.

## Packages

```
packages/core   pure engine, no Node-only and no DOM-only API; fetch, clock and cache are injected
packages/web    static page (Vite, plain DOM and SVG, CSS animations)        -> depends on core
packages/gate   CLI: hook-check, check, audit, journal-entry, and `gate "<command line>"`  -> depends on core
packages/mcp    necropolis-mcp, stdio MCP server                              -> depends on core
```

`core` imports from none of the others. Tests sit next to the code as `*.test.ts`. Tests never use the network; they read the recorded responses in `fixtures/`. `NECROPOLIS_FIXTURES=1` switches the gate and the MCP server to those fixtures.

### Core

`audit(text, fileName, deps)` parses `requirements.txt` or `package.json` (`parsers/`), asks the registries and OSV.dev through the injected `fetch` (`sources/`, at most 6 requests at a time), and scores each entry (`scoring/`). The result lists, per package, a state (`alive`, `adrift`, `wreck`, `unknown`), a `contaminated` flag with 0 to 3 rings, evidence, a successor where `data/successors.json` has one, and a template epitaph. `report/` renders the Markdown report. `checkPackage(ecosystem, name, version, deps)` runs the same lookup and scoring for one package. The 24-month and 48-month thresholds are set in `config.ts`.

### Web

`app.ts` reads the manifest, runs `audit` with browser dependencies (in-memory plus `sessionStorage` cache, 24 hours) or with the bundled sample (`#sample`, recorded fixtures, no network). The result is shown twice: the SVG scene (`scene/`) and the Manifest table (`table/`), which carries the same information. Both open the Ship's log evidence dialog (`shipslog.ts`). `report.ts` builds the Markdown for "Copy report". `sound.ts` is an optional toggle for a git-ignored audio file. Text from registries is inserted only as text nodes, and links pass `safeRegistryUrl`. The page is deployed to GitHub Pages by `.github/workflows/pages.yml` (`npm ci`, `npm test`, `npm run build`).

### MCP server

`necropolis-mcp` registers two tools, `check_package` and `audit_manifest`, and is listed in `.kiro/settings/mcp.json`. In live mode it uses Node `fetch`, the system clock and the same file cache as the gate (`~/.cache/necropolis/`, 24 hours). It is independent of the gate: deleting `packages/mcp` does not affect the hooks.

## Data flow

```mermaid
flowchart TD
    M["Manifest text<br/>requirements.txt or package.json"] --> P["parsers/<br/>parseRequirements, parsePackageJson"]
    P -->|"entries (cut at 150), warnings"| A["audit() in core/src/audit.ts"]
    A --> R["registry clients (sources/)<br/>pypi.ts, npm.ts via lookupRegistry"]
    A --> O["OSV client (sources/osv.ts)<br/>fetchOsvDataDetailed"]
    A --> S["data/successors.json<br/>loadSuccessors"]
    F["Injected fetch (6 at a time, 10 s timeout)<br/>or recorded fixtures"] -.-> R
    F -.-> O
    R --> SC["scoring/<br/>scorePackage, epitaph"]
    O --> SC
    S --> SC
    SC --> AR["AuditResult<br/>summary, packages, warnings"]
    AR --> W["Web: SVG scene and Manifest table<br/>(Ship's log dialog, Copy report)"]
    AR --> G["Gate CLI: gate audit<br/>(Markdown report on stdout)"]
    AR --> MCP["MCP server: audit_manifest<br/>(structured result and Markdown)"]
    AR -.->|"report/ renderMarkdown"| G
    AR -.->|"report/ renderMarkdown"| MCP
```

`checkPackage()` runs the same lookup, OSV query and scoring for one package. The gate hook and the MCP tool `check_package` call it instead of `audit()`.

## Status model

```mermaid
stateDiagram-v2
    [*] --> unknown: registry returned no data or 404
    [*] --> wreck: explicit signal (npm deprecated, PyPI yanked, classifier Inactive)
    [*] --> alive: last release within 24 months
    [*] --> adrift: 24 to 48 months of silence
    [*] --> wreck_presumed: more than 48 months of silence

    state "wreck (presumed lost)" as wreck_presumed
```

The state is decided in the order above, first match wins (`scorePackage` in `core/src/scoring/scorer.ts`). The two thresholds are `config.ADRIFT_MONTHS` (24) and `config.WRECK_MONTHS` (48) in `core/src/config.ts`. Age is measured in whole months, so "more than 24 (48) months" means at least 25 (49) full months. An age of 24 months, however many days beyond, is `alive`; 48 is `adrift`. A missing or unparsable release date counts as silence beyond 48 months.

`contaminated` is a flag beside the state, not a state:

```mermaid
flowchart LR
    S["any state except unknown"] --> Q{"pinned version<br/>and advisories<br/>from OSV or registry?"}
    Q -->|no| C0["contaminated = false, 0 rings"]
    Q -->|"1-2 advisories"| C1["contaminated, 1 ring"]
    Q -->|"3-5"| C2["contaminated, 2 rings"]
    Q -->|"6 or more"| C3["contaminated, 3 rings"]
```

A package with state `unknown` is never contaminated (0 rings). The gate blocks an install when the state is `wreck` or the package is contaminated. `alive`, `adrift` and `unknown` alone do not block.

## Install-time enforcement (deps-gate)

### Hook flow

```
agent shell call
  -> Kiro PreToolUse hook `deps-gate` (.kiro/hooks/deps-gate.json, matcher `shell`)
  -> node packages/gate/bin/gate.js hook-check   (event JSON on stdin)
  -> parse the command line as text
  -> Core checkPackage() for each package it names
  -> exit 0 (allow) or exit 2 (block, message on stderr)
```

The hook runs for every shell call. `hook-check` reads `tool_input.command` from stdin and parses the whole string. A command with no install command exits 0 at once, before the Core, the cache or any network code is loaded. The gate never executes the command line.

### Hook sequence

```mermaid
sequenceDiagram
    participant Agent
    participant Kiro as Kiro PreToolUse hook deps-gate
    participant Hook as gate hook-check
    participant Parse as parseCommandLine
    participant Gate as runGate
    participant Core as core checkPackage
    participant Src as File cache or fixtures
    participant Reg as Registries and OSV.dev

    Agent->>Kiro: shell tool call
    Kiro->>Hook: event JSON on stdin
    Hook->>Parse: tool_input.command (text only)
    alt no install request and no notes
        Hook-->>Kiro: exit 0 (allow, Core not loaded)
    else install named
        Hook->>Gate: load gate.js, runGate(commandLine, deps)
        loop each package, in command-line order
            Gate->>Gate: validate name and version
            Gate->>Core: checkPackage(ecosystem, name, version)
            Core->>Src: look up registry and OSV data
            alt NECROPOLIS_FIXTURES=1
                Src-->>Core: recorded fixture
            else cache hit (24 h)
                Src-->>Core: cached response
            else cache miss
                Src->>Reg: fetch
                Reg-->>Src: response or failure
                Src-->>Core: response (failure gives state unknown)
            end
            Core-->>Gate: state, contaminated, evidence, successor
        end
        Gate-->>Hook: GateResult, verdict allow or block
        alt verdict block (wreck or contaminated)
            Hook-->>Kiro: exit 2, block message on stderr
            Kiro-->>Agent: stderr verbatim: evidence, successor with source, "Install X instead."
        else verdict allow
            Hook-->>Kiro: exit 0, notes on stderr if any
        end
    end
    Note over Hook: After 10 s, an internal error or unusable event input: note on stderr, exit 0 (fail open)
```

### Exit codes

Exit code 2 is the only code that blocks a tool call. Exit code 1 does not block, and the Kiro documentation that says otherwise is wrong for kiro-cli 3.8.1. `hook-check` therefore never exits 1. An internal error in the gate is reported as a note and exits 0 (fail open). When the hook exits 2, the agent receives the gate's stderr verbatim.

### Block message

The message lists every blocked package with its evidence and, where one exists, its successor with the source URL. It ends with one sentence "Install <successor> instead." for each blocked package that has a successor, in command-line order (owner ruling, 2 December 2026). A message that names a successor and ends this way led the agent to install that successor in the probe.

### Running the gate from any directory

The gate can be called by absolute path from any working directory. With `NECROPOLIS_FIXTURES=1` it resolves the fixture files relative to its own location, not the current directory.

### Verified behaviour (kiro-cli 3.8.1, 2 December 2026)

- Hooks load only in the v3 engine. Scripted sessions must use `--v3 --trust-workspace`.
- A v2 session skips the hook silently, and the install runs.
- `--trust-all-tools` does not bypass the hook.
- Stdin carries `tool_name` (`execute_bash`), `tool_input.command` and `tool_input.cwd`. `tool_input.cwd` can be null, and then the top-level `cwd` is used.
- The agent can call an absolute path (`/usr/bin/npm install request`) and chain commands (`cd app && npm install request`). The gate parses the whole string.

### Kiro IDE 1.5.37: verified on 3 December 2026 (A5)

The owner checked the hooks in Kiro IDE 1.5.37 on 3 December 2026. With the project folder trusted and the window reloaded (Developer: Reload Window), the Pre Tool Use hook ran when the IDE agent was asked to run `npm install request`. The install was blocked, the agent quoted the deprecation evidence and the successor `got`, and `package.json` stayed unchanged. The Stop hook (`report-on-stop`) also ran. Evidence: a probe hook log showed PreToolUse with `tool_name` `execute_bash` and `tool_input.command` `npm install request`, and a chat screenshot.

A first attempt in the same window, opened before the folder was trusted and without a reload, did not run the hooks. After adding or changing hooks, or trusting a folder, the IDE window must be reloaded.

Checklist:

- [x] The `deps-gate` hook loads in the IDE (after trust and reload).
- [x] Matcher `shell` matches the IDE's shell tool (`execute_bash`).
- [x] Stdin carries `tool_input.command`.
- [x] A hook that exits 2 blocks the tool call.
- [ ] A hook that exits 1 does not block it (not run in the IDE; verified only in kiro-cli 3.8.1).

### No fallback hook

No fallback agent hook exists. If the IDE check fails, a Fallback_Hook (Requirement 8.12) is added then, for the failing surface only. Enforcement on that surface would depend on the agent following the hook's prompt (Requirement 8.13). It would not be a hard block.

### Known gap: hook timeout

The hook timeout is 15 seconds. A process killed by that timeout cannot fail open from inside the gate. The effect of a hook timeout on the tool call has not been verified. To keep the risk small, the gate exits before loading the Core for commands that are not installs.

## Journal hook (report-on-stop)

```
agent turn ends
  -> Kiro Stop hook `report-on-stop` (.kiro/hooks/report-on-stop.json)
  -> node packages/gate/bin/gate.js journal-entry   (event JSON on stdin)
  -> append one entry to docs/kiro-journal.md, or nothing
  -> always exit 0
```

The verified `Stop` event carries only `session_id`, `hook_event_name` and `cwd`. The entry is derived by the hook from files only: a timestamp, a short session id prefix, the surface (from the presence of `KIRO_SESSION_ID` or `KIRO_CHAT_LOG_FILE`, never their values), the branch or commit, the spec task files that changed, and the files modified since the previous entry. A turn with no changed file appends nothing. The journal is append-only.

### No hook executes git or any repository-configured command

A repository can carry configuration that makes git run a program (`core.fsmonitor`, clean and smudge filters, `diff.<name>.textconv`, `core.sshCommand`, `core.hooksPath`, per-worktree configuration in `config.worktree`). A list of such keys keeps missing cases, so the hooks do not start any process. No non-test source file in `packages/gate/src` or `packages/mcp/src` uses `child_process`. A static test enforces this, and it covers `hook-check` (the `deps-gate` path) as well.

- **Branch or commit:** `packages/gate/src/head-reader.ts` reads at most 256 bytes of `.git/HEAD` in the trusted workspace root as plain text. It accepts `ref: refs/heads/<name>` (strict pattern, 100 characters at most, no `..`) and a 40 or 64 digit hex id. A `gitdir:` file is followed only for a relative path with no `..` that stays inside the root. A symlinked `.git` or `HEAD`, control characters and anything else give "unknown".
- **Changed files:** `packages/gate/src/bounded-walk.ts` lists files whose modification time is newer than the timestamp of the previous journal entry, or newer than 2 hours before now for the first entry. The walk is bounded (depth 8, 2000 directories, 20000 files, 5 seconds), skips `.git`, `node_modules`, `dist`, `coverage`, `.cache` and the journal, does not follow symlinks, and reads names and times only. At most 20 names of 120 characters are listed, control characters are removed, and a reached limit adds "File list incomplete: scan limit reached."
- **Task progress:** comparing checkboxes with the last commit needs git, so the entry lists only the `.kiro/specs/<spec>/tasks.md` files that changed. It does not list completed task titles.
- **Limitation:** selection by modification time includes any file changed by the user or another process in the window, and omits a change made before the previous entry.
- **Trusted root:** the directory the hook process runs in. The event `cwd` is only compared with it. The raw event and environment values are never written, a symlinked journal is not appended to, and the command always exits 0.


## What is verified and what is not

| Area | Status |
| --- | --- |
| `deps-gate` and `report-on-stop` in kiro-cli 3.8.1 (v3 engine, `--v3 --trust-workspace`) | Verified by probe on 2 December 2026 |
| Exit code 2 blocks; exit code 1 does not | Verified in kiro-cli 3.8.1 |
| Same hooks in the Kiro IDE 1.5.37 | Verified by the owner on 3 December 2026 (folder trusted, window reloaded); exit code 1 was not tested in the IDE |
| Effect of a hook timeout on the tool call | **Not verified** |
| Behaviour of an agent that is told to install the named successor | Observed in the probe, not guaranteed |
| Core, gate, MCP server and web page | Covered by the test suites (unit and property-based, on fixtures) |
| Live registry answers | Not covered by tests; fixtures were captured on the dates recorded in `fixtures/` |
| Any custom Kiro agent | None exists (`.kiro/agents/` is empty) |
