# Provenance

This file records who or what produced each part of this repository. It is kept
up to date with every commit. Nothing here is hidden or rounded up in Kiro's favour.

## Roles

| Who | What they do |
|---|---|
| Piotr Kaczmarski (owner, sole entrant) | Decides scope, licence and design; approves every spec phase (requirements, design, tasks); records the demo video; submits the entry. |
| Kiro agent (`kiro-cli` 3.x, V3 harness, and later Kiro IDE / Kiro Web) | Writes the product: source code, tests, specs, steering files, hooks, MCP configuration, README and other docs, unless listed below. |
| General-purpose AI assistant (Claude Code, Anthropic), running in the owner's terminal on the owner's instructions | Starts `kiro-cli` sessions and passes them prompts (briefs); reads the results; runs tests, builds and `git` commands; keeps this file. Outside the repository: research, briefs, review notes, video editing, submission drafts. It does not write product code. |

## Kiro sessions

| # | Date | Surface | Started by | Prompt (summary) | Files produced | Credits used |
|---|---|---|---|---|---|---|
| 1 | 2026-11-25 | kiro-cli 3.6.0, V3, `--no-interactive`, model `auto` | assistant | create first-draft `README.md`, `TRADEMARKS.md`, `LICENSE-ASSETS.md`, `.gitignore` from a brief | those four files | 0.46 for sessions 1–2 together |
| 2 | 2026-11-25 | kiro-cli 3.6.0, V3, `--resume` | assistant | two wording fixes in README (Provenance, Trademarks) and TRADEMARKS.md (§7(e)) | edits to README.md, TRADEMARKS.md | (see 1) |
| 3 | 2026-11-25 | kiro-cli 3.6.0, V3, `--no-interactive`, model `auto` | assistant | create four steering files (product, tech, structure, design-system with `fileMatch web/**`) from a brief based on the project plan | `.kiro/steering/*.md` | 0.75 |
| 4 | 2026-11-25 | kiro-cli 3.6.0, V3, `--no-interactive --mode spec`, model `auto` | assistant | new Feature Spec `core-analysis` (Requirements-First): generate requirements from a scope brief based on the project plan | `.kiro/specs/core-analysis/requirements.md`, `.config.kiro` | 1.46 |
| 5 | 2026-11-25 | kiro-cli 3.6.0, V3, spec mode, `--resume` | assistant | review fix: wrong ecosystems in Requirement 9.2 | edit to requirements.md | 1.20 |
| 6 | 2026-11-25 | kiro-cli 3.6.0, V3, spec mode, `--resume` | assistant | design phase of `core-analysis` (first attempt failed with an expired CLI token, no output; re-login, retry) | `.kiro/specs/core-analysis/design.md` | 2.21 |
| 7 | 2026-11-25 | kiro-cli 3.6.0, V3, spec mode, `--resume` | assistant | review fix in design (epitaph `{survivors}` = successor) and tasks phase of `core-analysis` (14 tasks; none executed) | design.md edit, `.kiro/specs/core-analysis/tasks.md` | 3.00 |

### Sessions of 27 November and 1 December 2026 (reconstructed)

These rows were added on 2 December 2026 from `git log` only (commit time, message and file list);
they were not written down at the time of the sessions. Each commit holds the output of one
`kiro-cli` session started by the assistant, one spec task per session. The exact CLI version,
flags and the credits of each session are not part of the git history and are therefore not
stated here. Each session also updated `.kiro/specs/core-analysis/tasks.md` and `tasks.meta.json`.

| # | Date | Surface | Started by | Prompt (summary) | Files produced | Commit |
|---|---|---|---|---|---|---|
| 8 | 2026-11-27 | kiro-cli (reconstructed) | assistant | Task 1 of `core-analysis`: workspace scaffolding and config | root `package.json`, `package-lock.json`, `packages/core/{package.json,tsconfig.json,vitest.config.ts}`, `src/config.ts` + test | `50f2609` |
| 9 | 2026-11-27 | kiro-cli (reconstructed) | assistant | Task 2: shared type definitions | `packages/core/src/{audit.ts,parsers/types.ts,scoring/scorer.ts,sources/types.ts}` | `c4b88af` |
| 10 | 2026-11-27 | kiro-cli (reconstructed) | assistant | Task 3: `requirements.txt` parser with property and acceptance tests | `parsers/requirements.ts` + 2 test files | `6f39685` |
| 11 | 2026-11-27 | kiro-cli (reconstructed) | assistant | Task 4: `package.json` parser with property and acceptance tests | `parsers/package-json.ts` + 2 test files | `15f1078` |
| 12 | 2026-11-27 | kiro-cli (reconstructed) | assistant | Task 5: concurrency limiter | `sources/concurrency.ts` + test | `b797dc0` |
| 13 | 2026-11-27 | kiro-cli (reconstructed) | assistant | Task 6: fixture-mode fetch adapter | `sources/fixture-fetch.ts` + test, first files under `fixtures/` | `5d71b95` |
| 14 | 2026-12-01 | kiro-cli (reconstructed) | assistant | fix `tsc` errors in `packages/core` (not a spec task) | edits to 6 parser source/test files | `bc404d2` |
| 15 | 2026-12-01 | kiro-cli (reconstructed) | assistant | Task 7: PyPI client | `sources/pypi.ts` + fixture test, `fixtures/pypi/*` | `02714f6` |
| 16 | 2026-12-01 | kiro-cli (reconstructed) | assistant | Task 8: npm client | `sources/npm.ts` + fixture test, `fixtures/npm/*` | `d8eff8d` |
| 17 | 2026-12-01 | kiro-cli (reconstructed) | assistant | Task 9: OSV.dev client | `sources/osv.ts` + test | `118fb92` |
| 18 | 2026-12-01 | kiro-cli (reconstructed) | assistant | Task 10: scorer, epitaphs, successor lookup | `scoring/{scorer,epitaph}.ts`, `successors/lookup.ts` + tests, `data/successors.json` | `218609c` |
| 19 | 2026-12-01 | kiro-cli (reconstructed) | assistant | Task 11: `audit()`, Markdown report, JSON schema | `audit.ts`, `audit-schema.json`, `validate.ts`, `index.ts`, `report/markdown.ts` + tests | `b9992e0` |
| 20 | 2026-12-01 | kiro-cli (reconstructed) | assistant | Task 12: checkpoint (tests) | `tasks.md` status only | `4eb2b0e` |
| 21 | 2026-12-01 | kiro-cli (reconstructed) | assistant | Task 13, incomplete: session stopped when the monthly credit limit was reached | `scripts/capture-fixtures.ts`, re-captured real registry responses in `fixtures/`, test adjustments; sub-tasks 13.1–13.4 left unchecked | `52d30f4` |

### Sessions of 2 December 2026

Recorded on the day. Credits are the difference of the `kiroween26` bonus-credit counter
(`kiro-cli chat --no-interactive "/usage"`) read before and after each session; the counter stood
at 0.00 before session 22 and at 64.87 after session 31. Trusted tools in every session:
`fs_read,fs_write,execute_bash,grep,glob,code`. After each code session the assistant ran
`npx vitest run` and `npx tsc --noEmit` in `packages/core` itself. The specs `orbit-scene` and
`mcp-gate` are drafts awaiting the owner's acceptance; none of their tasks has been executed.

| # | Surface | Started by | Prompt (summary) | Files produced | Credits used | Outcome / commit |
|---|---|---|---|---|---|---|
| 22 | kiro-cli 3.8.1, V3, `--no-interactive --mode spec`, model `auto` | assistant | Task 13 of `core-analysis` (13.1–13.4), finishing the session cut off on 1 Dec: verify capture script, two sample manifests, full-round fixture acceptance test | `fixtures/sample-requirements.txt`, `fixtures/sample-package.json`, 56 added fixture files, `audit.fixture.test.ts` rewritten, `scripts/capture-fixtures.ts` (incremental mode), fix in `sources/npm.ts` (repository shorthand) | 15.25 | 172 tests pass, `tsc` clean; `70a7c9e` |
| 23 | kiro-cli 3.8.1, V3, `--no-interactive --mode spec`, model `auto` | assistant | Task 14: final checkpoint | `tasks.md` status only | 0.67 | 172 tests pass; `0064070` |
| 24 | kiro-cli 3.8.1, V3, `--no-interactive --mode spec`, model `auto` | assistant | new Feature Spec `orbit-scene` (Design-First): design phase from a scope brief based on the project plan | `.kiro/specs/orbit-scene/design.md` | 2.73 | draft |
| 25 | kiro-cli 3.8.1, V3, `--no-interactive --mode spec`, model `auto` | assistant | security fix requested after a review of the pushed code: validate registry-supplied URLs (http/https only), percent-encode URLs in Markdown links; add Requirement 10 and task 15 | `sources/safe-url.ts` + tests, edits to `npm.ts`, `pypi.ts`, `osv.ts`, `successors/lookup.ts`, `report/markdown.ts`, spec files | 11.75 | 214 tests pass; `8d79ce9`. Side effect reported by Kiro: `git+https://`/`git://` npm repository URLs are now dropped |
| 26 | kiro-cli 3.8.1, V3, spec mode, `--resume-id` | assistant | `orbit-scene`: requirements phase derived from the design, plus link-safety and text-not-HTML requirements | `.kiro/specs/orbit-scene/requirements.md`, design.md edits | 3.81 | draft |
| 27 | kiro-cli 3.8.1, V3, spec mode, `--resume-id` | assistant | `orbit-scene`: tasks phase (14 entries; none executed) | `.kiro/specs/orbit-scene/tasks.md`, design.md edits | 10.16 | draft; `e128e0e` |
| 28 | kiro-cli 3.8.1, V3, `--no-interactive --mode spec`, model `auto` | assistant | new Feature Spec `mcp-gate` (Requirements-First): requirements phase from a scope brief | `.kiro/specs/mcp-gate/requirements.md` | 3.30 | draft |
| 29 | kiro-cli 3.8.1, V3, spec mode, `--resume-id` | assistant | `mcp-gate`: design phase | `.kiro/specs/mcp-gate/design.md` | 9.32 | draft |
| 30 | kiro-cli 3.8.1, V3, spec mode, `--resume-id` | assistant | `mcp-gate`: tasks phase (11 entries; none executed) | `.kiro/specs/mcp-gate/tasks.md` | 4.10 | draft; `9ef792f` |
| 31 | kiro-cli 3.8.1, V3, `--no-interactive --mode spec`, model `auto` | assistant | second security fix from the same review: Markdown-injection gaps in `report/markdown.ts` (backslash, backticks, lone CR, control characters); criterion 10.10 and task 16 | `report/markdown.ts` + tests, spec files | 3.78 | 238 tests pass; `c66cea4` |

### Sessions of 2 December 2026, after the owner's acceptance (12:50 CET)

The owner accepted the specs `orbit-scene` and `mcp-gate` with five rulings (npm repository URL
mapping, fail-open kept, Sound toggle with a git-ignored track, `packages/web`, hook contract taken
from a probe run outside the repository). Same surface for every row unless stated: kiro-cli 3.8.1,
`--v3 --no-interactive --mode spec`, model `auto`, trusted tools
`fs_read,fs_write,execute_bash,grep,glob,code`, started by the assistant. Credits are the
difference of the `kiroween26` counter before and after the session (84.50 after session 32).
After each session the assistant ran the tests, type check and build itself before committing.

| # | Prompt (summary) | Files produced | Credits used | Outcome / commit |
|---|---|---|---|---|
| 32 | write the five rulings into the specs (spec text only): Requirement 10 of `core-analysis` and new task 17; `orbit-scene` Requirement 19 and task 13 (Sound toggle); `mcp-gate` verified hook contract, task 1 recorded as answered by the external probe | 9 spec files under `.kiro/specs/` | 19.63 | `c1a53b4` |
| 33 | Task 17 of `core-analysis`: map `git+https://`, `git+ssh://`, `git://` and `github:` npm repository values to a validated `https://` URL | `sources/npm.ts`, two test files, task status | 3.78 | 262 tests pass, `tsc` clean; `dff1ff9` |
| 34 | Task 1 of `orbit-scene` (1.1–1.8): steering and `.gitignore` aligned with `packages/web`, core prerequisites (`advisoryCount`, injectable successors, exports), web workspace scaffold, safe DOM helpers, sample mode, plain Manifest table, link-safety and inert-text property tests | `packages/web/*` (config, 6 source files, 6 test files, 2 test generators), edits in `packages/core`, `docs/third-party.md`, steering, `.gitignore`, root `package.json` and lock file | 18.15 | core 265 and web 34 tests pass, build and `tsc` clean; `a361ca4` |
| 35 | Task 2 of `orbit-scene` (2.1–2.2): GitHub Pages workflow and build/deployment checks | `.github/workflows/pages.yml`, `packages/web/src/build.test.ts` | 2.61 | core 265 and web 47 tests pass, build clean; see git log "Task 2: orbit-scene" |
| 36 | Tasks 2–3 of `mcp-gate` (2.1–2.3, 3.1–3.2): gate package scaffold, command-line parser with the exactness property test, Core `checkPackage`, `undici` fixtures captured live | `packages/gate/*` (shim, parser, 2 test files), `packages/core/src/{check-package,registry-lookup}.ts` + test, `fixtures/npm/undici-*.json`, edits to `audit.ts`, `index.ts`, `scripts/capture-fixtures.ts`, `packages/web/src/modes.ts` (sample date) | 14.86 | core 273, gate 36, web 47 tests pass, `tsc` and build clean; `7e4e6c4` |
| 37 | Tasks 4–6 of `mcp-gate` (4.1, 4.2, 4.6, 4.8, 5, 6.1–6.3) plus the owner's ruling that a block message lists every blocked package with its successor: name validation, `runGate`, rendering, CLI, `hook-check`, `.kiro/hooks/deps-gate.json`, `docs/architecture.md` | 6 gate source files, 6 gate test files, hook file, `docs/architecture.md`, spec edits | 24.53 | core 273, gate 117, web 47 tests pass, `tsc` and build clean; `7c122b5`. Kiro reported one Core defect it left alone: an empty date in one evidence line for a deprecated npm package without a pinned version |
| 38 | Task 18 of `core-analysis`: the Core defect from session 37 (no empty date in evidence facts), with regression tests | `scoring/scorer.ts`, 2 test files, spec edits | 3.44 | core 276 tests pass; `dfce777` |
| 39 | Tasks 3–4 of `orbit-scene`: live mode (clock, session cache, input, scanning) with unit and integration tests, checkpoint | `packages/web/src/{clock,cache,input}.ts`, 3 test files, `test-dom.ts`, edits to `app.ts`, `modes.ts`, `index.html` | 10.72 | web 70 tests pass, build clean; `0a8d561` |
| 40 | Task 5 of `orbit-scene`: scene layout with the placement property test, SVG scene with labelled placeholders | `packages/web/src/scene/{layout,scene}.ts`, 3 test files, `app.ts` | 10.72 | web 91 tests pass, build clean; `ba03c8a`. The property test found an overlap in crowded bands, which Kiro fixed in the same session |
| 41 | Bugfix (task 4.1 of `orbit-scene`). The assistant opened the built page in a real browser and the sample did not load: the bundle imported the JSON schema as a `data:` URL, which a browser refuses. The assistant made the swallowed exception visible in a throwaway build outside the repository and passed the error text to Kiro | edits to `packages/core/src/{validate,registry-lookup}.ts`, `sources/{fixture-fetch,types}.ts`, `successors/lookup.ts`, `packages/gate/src/node-deps.ts`, `app.ts`, two `tsconfig.json`, `build.test.ts` (bundle scan), spec notes | 6.29 | core 276, gate 117, web 93 tests pass; `7d22621`. Checked by the assistant in a browser, locally under a sub-path and at https://medelin.github.io/necropolis/ (30-row table) |
| 42 | `#sample` on first load (requested after the owner's look at the live page), then tasks 6–7 of `orbit-scene`: colour tokens, bundled fonts with asset records, wording with Property 3, state shapes, contamination rings with Property 4, checkpoint | `packages/web/styles/{tokens,fonts,base,scene}.css`, `src/wording.ts`, `src/scene/shapes.ts`, 6 test files, 4 font files downloaded by Kiro from the upstream repositories (Cinzel, IBM Plex Mono, SIL OFL 1.1), `LICENSES/OFL-*.txt`, `packages/web/assets/ASSETS.md`, edits to README and `LICENSE-ASSETS.md` paths | 21.68 | web 125 tests pass, build clean; `f2a0230` |
| 43 | two corrections found by the assistant on the deployed page (overlapping labels, "1 advisory"), then task 8: header, view toggle, skip link, summary, Property 2 (scene/table equivalence) | `src/{view,summary}.ts`, `styles/layout.css`, 4 test files, edits to layout, scene, shapes, table, wording | 14.44 | web 143 tests pass; `1a26a9a` |
| 44 | Task 9: Ship's log evidence dialog, opened from scene and table, site-level link-safety and injection tests | `src/shipslog.ts`, `styles/shipslog.css`, 3 test files, edits to scene, table, app | 4.59 | web 151 tests pass; `d8e0b0b`. Checked by the assistant on the deployed page: Enter on "nose" opens the dialog with six evidence items, epitaph and successor; Escape closes it |
| 45 | visual defects the assistant and the owner saw on the deployed page (objects clipped at the top of a band, labels over hulls and rings, rows too close, band heights, input area), the owner's request for a "How it works" explainer (new requirement and task), then tasks 10–11: keyboard navigation, focus ring, Motion toggle, CSS animations, checkpoint | `src/{a11y,motion,explainer}.ts`, `styles/{a11y,motion,explainer}.css`, 7 test files, edits to layout, scene, shapes, app, spec files | 37.72 | web 258 tests pass; `a0370c8`. Checked by the assistant on the deployed page at 1366, 1440 and 390 px width: 30 objects, none outside the scene, none overlapping, no horizontal scroll |
| 46 | Tasks 12–13: "Copy report" (Markdown export) and the Sound toggle with a git-ignored track at `packages/web/public/audio/theme.mp3`, hidden when the file is absent at build time | `src/{report,sound}.ts`, `styles/report.css`, 4 test files, edits to app, `vite.config.ts`, README, `ASSETS.md` | 14.63 | web 287 tests pass; `6e4f235`. No audio file is tracked |
| 47 | Tasks 7–8 of `mcp-gate` (7.1, 7.3, 8.1, 8.2): file cache, live mode with request timeouts, `gate audit`, `journal-entry`, `.kiro/hooks/report-on-stop.json` | `packages/gate/src/{file-cache,audit-cmd,journal}.ts`, 5 test files, edits to `cli.ts`, `hook-check.ts`, `node-deps.ts`, hook file | about 12.0 (counter 273.02 before, 285.03 after; the reading includes two stray prompts caused by the assistant's own usage query) | gate 157 tests pass; `2657bf0`. Live-mode hook checked by the assistant by hand: `request` and `nose` blocked, `undici` allowed, 0.5–1.5 s per call |
| 48 | Task 8.3 and checkpoint 9 of `mcp-gate`. The assistant captured one real `Stop` event with a one-prompt scripted session (`NECROPOLIS_RECORD_STOP_EVENT` set); the event carries only `session_id`, `hook_event_name` and `cwd`, so Kiro rewrote Requirement 9: entries come from the changed files and the task checkboxes, idle turns write nothing | `packages/gate/src/journal.ts` + test, `fixtures/hooks/stop-event.json`, spec edits, `docs/kiro-journal.md` reset to its title | 10.08 | gate 172 tests pass; `c6c4345`. From here on `docs/kiro-journal.md` is written by the hook at the end of each Kiro session |
| 49 | Task 10 of `mcp-gate`: `packages/mcp` with the tools `check_package` and `audit_manifest` (official SDK, stdio) | `packages/mcp/*` (shim, 7 source files, 2 test files), `docs/third-party.md`, lock file, a de-duplication of gate notes with a test | 11.17 | `0ffa013`. Kiro's own permission rule (`kiro-scope`) refused the write of `.kiro/settings/mcp.json`, so the session stopped before 10.2 was complete; see the table below for how the file was created |
| 50 | security fix requested after a review of the pushed code: the journal hook ran `git status` in a directory named by the hook event, where a hostile repository configuration could run commands. Git now runs only inside the trusted workspace, through one helper with a fixed safe configuration, a reduced environment and a timeout (Requirement 9.11, task 8.4). Then the open items of 10.2 and checkpoint 11 | `packages/gate/src/git.ts` + test, `journal.ts` + test, spec edits | 9.01 | core 276, gate 186, mcp 15, web 287 tests pass, `tsc` and build clean; `8ac7132`. The assistant also ran a stdio round trip against the server by hand (`initialize`, `tools/list`, `check_package` for `request`: `wreck`) |
| 51 | Tasks 14–15 of `orbit-scene` (sortable Manifest, star layers, scan line, extended layout properties, final checkpoint) and two defects the assistant saw on the deployed page (labels under 13 px on screens narrower than 1600 px, the empty band over the planet arc) | `src/scene/{stars,scanline}.ts`, 5 test files, edits to layout, scene, shapes, table, app, styles | 14.24 | web 339 tests pass; `8f1d7e4`. Checked on the deployed page: 30 objects, no overlap, smallest label 13.1 px |
| 52 | second security review of the journal hook: repository-local filters, `textconv`, `core.sshCommand`, includes and submodules could still run commands during `git status`. Kiro wrote Requirements 9.12–9.16 and task 8.5, then stopped because its task executor refused to start the task | spec edits only | 5.57 | no code; continued in 53 |
| 53 | same conversation (`--resume`), told to implement task 8.5 directly: a configuration check before any other git call, the skip entry "Git information skipped: the repository configuration is not trusted.", `--ignore-submodules=all` | `packages/gate/src/{git,journal}.ts` + tests, spec edits | 6.52 | gate 226 tests pass; `5e0b304` |
| 54 | closing session: README brought up to date, `docs/architecture.md`, parent task checkboxes, the eight optional property tests of `mcp-gate` (2.4–2.6, 4.3–4.5, 4.7, 7.2) | `README.md`, `docs/architecture.md`, 8 test files, `packages/gate/src/render.ts` | 9.58 | gate 244 tests pass; `5f91478`. Property 9 found that the gate renderer could print an unvalidated URL; Kiro fixed the renderer |
| 55 | third security review: the configuration check of session 53 missed the per-worktree configuration. Decision of the owner: the hooks execute no git and no other command. Kiro deleted `git.ts`, reads the branch from `.git/HEAD` as text and finds changed files with a bounded file walk; tests spy on every `child_process` export (Requirement 9.11 rewritten, task 8.6) | `packages/gate/src/{head-reader,bounded-walk}.ts`, `journal.ts`, 5 test files, `git.ts` and its test deleted, spec, README and architecture edits | 15.80 | core 276, gate 228, mcp 15, web 339 tests pass, `tsc` and build clean; `3a23606`. No non-test source file in the repository imports `child_process` |
| 56 | README tagline restored to the original wording by owner decision; one line in README.md changed by Kiro | `README.md` (line 3) | n/a | committed as 276b75e |
| 57 | kiro-cli, started by the assistant | assistant | README and architecture updated after the IDE hook verification of 3 December 2026 | `README.md`, `docs/architecture.md` | n/a | documentation only |
| 58 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | task B1: closed box 8.6 in `mcp-gate/tasks.md`; commit `c29109b` | `.kiro/specs/mcp-gate/tasks.md` | 0.49 for row 58 and the interrupted first attempt of row 59 together (group total) |
| 59 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | task K1: custom agent `necropolis-engineer` and manual steering `testing.md`; from this row on the sessions ran through that agent; commit `87e8857` | `.kiro/agents/necropolis-engineer.json`, `.kiro/steering/testing.md` | 6.61 for rows 59 to 61 together (group total) |
| 60 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | task D2: Mermaid diagrams in `docs/architecture.md`; commit `9016525` | `docs/architecture.md` | (see 59, group total) |
| 61 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | task T1: gap tests for core and gate; 2 product defects reported and not fixed; commit `c54ff1b` | 7 new test files | (see 59, group total) |
| 62 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | task T2: robustness tests for audit and live mode; 2 defects reported; commit `a0c9170` | test files | 10.29 for rows 62 to 66 and row 57 together (group total) |
| 63 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | task F1: fix of the two defects with regression tests; commit `05948e0` | `npm.ts`, `osv.ts`, regression tests | (see 62, group total) |
| 64 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | task Q1: requirements 6.2 and 6.4 worded as whole months, scorer unchanged; commit `d236a18` | spec edits | (see 62, group total) |
| 65 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | task T3: contrast and reduced-motion tests; 2 known contrast gaps marked `it.fails`, CSS fix deferred; commit `50ccb03` | test files | (see 62, group total) |
| 66 | 2026-12-03 | kiro-cli 3.8.1, V3 | assistant | a diagnostic probe hook file created for the IDE test; never committed and removed | none (file removed) | (see 62, group total) |
| 67 | 2026-12-03 | kiro-cli 3.8.1, V3, agent `necropolis-engineer` | assistant | Q2: the epitaph of an unknown package names its successor, test `scorer.unknown-successor.test.ts` restored; contrast fix: new token `--control-line` `#5a6890` (3.34:1 on `--panel`, 3.66:1 on `--void`) used for the file input and textarea border and the report text box, the two `it.fails` cases in `contrast.test.ts` made normal tests; tests: core 470, gate 244, mcp 15, web 402; commit `23003c3` | `packages/core/src/scoring/scorer.ts`, `scorer.unknown-successor.test.ts`, `packages/web/styles/{tokens,base,report}.css`, `packages/web/src/contrast.test.ts` | 1.85 (counter 385.28 to 387.13) |

The credit counter was read only between groups, so the Credits column gives group totals and the cost of a single row was not measured. Row 57 was written before rows 58 to 66 were summarised, so the numbering follows the summary, not the clock.

MCP verification (2 December 2026, 17:50 CET), run by the assistant in this repository with
`NECROPOLIS_FIXTURES=1 kiro-cli chat --v3 --no-interactive --trust-workspace --trust-all-tools`:
Kiro loaded `necropolis-mcp` from `.kiro/settings/mcp.json` and called both tools,
`check_package` (npm `request`: wreck, successor `got`) and `audit_manifest`
(`fixtures/sample-package.json`: 15 packages, 7 wrecks, 4 contaminated). The transcript is kept
outside the repository.

IDE hook verification (3 December 2026), run by the owner in the Kiro IDE 1.5.37, not by an agent: with
the project folder trusted and the window reloaded, the IDE agent was asked to run `npm install request`.
The `deps-gate` hook blocked it, the agent quoted the deprecation evidence and the successor `got`, and
`package.json` stayed unchanged; `report-on-stop` also ran. A probe hook log showed PreToolUse with
`tool_name` `execute_bash` and `tool_input.command` `npm install request`; a chat screenshot also exists.
A first attempt in the same window, opened before the folder was trusted and without a reload, ran no
hooks. The log and screenshot are kept outside the repository.

GitHub Pages: the owner set the Pages source to "GitHub Actions" in the repository settings on
2 December 2026; the workflow from session 35 has deployed every push since.

Hook verification (2 December 2026, 13:55 CET), run by the assistant in a throwaway directory outside
the repository with a copy of `deps-gate.json` pointing at this repository's gate, fake `npm`/`pip`
first on `PATH`, `NECROPOLIS_FIXTURES=1`, and
`kiro-cli chat --v3 --no-interactive --trust-workspace --trust-all-tools "Run exactly this shell command … "`:
`npm install request` was blocked (the agent quoted the deprecation evidence and the successor `got`);
`pip install nose` was blocked and the agent installed `pytest` instead; `npm install undici` ran.
The three sessions cost 0.36 credits together. The transcripts are kept outside the repository.

## Files written outside Kiro

| File | Written by | Why not in Kiro |
|---|---|---|
| `LICENSE` | downloaded verbatim from https://www.gnu.org/licenses/agpl-3.0.txt by the assistant (sha256 `0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0`) | the official licence text must not be regenerated by a model |
| `docs/provenance.md` | the assistant | this is the assistant's own record of who did what |
| `.kiro/settings/mcp.json` | created on 2 December 2026 by the Kiro command `kiro-cli mcp add --name necropolis-mcp --scope workspace --command node --args packages/mcp/bin/necropolis-mcp.js`, run by the assistant; the assistant then removed the empty `"env": {}` key the command had added | the Kiro agent is not allowed to write its own settings folder (permission rule `kiro-scope`, session 49); the spec requires an entry with `command` and `args` only |
| `docs/kiro-journal.md` | the `report-on-stop` hook (code written by Kiro), at the end of each Kiro session from session 48 on | it is the hook's output, not hand-written |
