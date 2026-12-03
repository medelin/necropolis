# Necropolis

[![CI](https://github.com/medelin/necropolis/actions/workflows/ci.yml/badge.svg)](https://github.com/medelin/necropolis/actions/workflows/ci.yml)

Every project orbits a graveyard. See which of your dependencies are dead, and keep your AI agent from salvaging them.

## For judges

**60-second path.** Open <https://medelin.github.io/necropolis/#sample>. Read the orbit scene, then the Manifest table, which carries the same information. Open the Ship's log of a wreck to see its evidence and the link to the source. Press Copy report to get the Markdown report.

**Where Kiro was used.**
- Three specs in `.kiro/specs/` (`core-analysis`, `orbit-scene`, `mcp-gate`), each with requirements, design and tasks. Every task box is checked.
- Steering in `.kiro/steering/`.
- Two hooks in `.kiro/hooks/`. `deps-gate` blocks installing dead or contaminated packages and names a successor. It was verified in kiro-cli 3.8.1 and Kiro IDE 1.5.37.
- The MCP server in `packages/mcp`.
- The custom agent `.kiro/agents/necropolis-engineer.json`.

**How to verify.** Run `npm ci`, `npm test` and `npm run build`. `npm test` ran 1129 tests across four packages on 3 December 2026 (core 468, gate 244, mcp 15, web 402). Diagrams are in [docs/architecture.md](docs/architecture.md).

**Who wrote what.** [docs/provenance.md](docs/provenance.md) lists every Kiro session and the files written outside Kiro. [docs/kiro-journal.md](docs/kiro-journal.md) is written by the `report-on-stop` hook.

## What it is

Necropolis is a static web page that draws a project's dependencies (from `requirements.txt` or `package.json`) as the orbit of a graveyard planet. Maintained packages fly in formation; silent ones drift; packages with an explicit registry signal (deprecated, yanked, or Inactive) are wrecks; packages with known vulnerabilities carry radiation rings. Every object shows its evidence from PyPI, npm, and OSV.dev with direct source links.

The same TypeScript engine runs as an MCP server (`necropolis-mcp`) and as a Kiro Pre Tool Use hook (`deps-gate`) that blocks installs of wrecked packages.

Principle: evidence, not verdicts.

## Live demo

<https://medelin.github.io/necropolis/>. The bundled sample opens directly at <https://medelin.github.io/necropolis/#sample>. The sample is audited from recorded fixtures, so it needs no network.

The page offers a graveyard-orbit scene and a "Manifest" table that carries the same information, an evidence dialog for each package (the Ship's log), and a "Copy report" button that puts a Markdown report on the clipboard. Live mode (your own `requirements.txt` or `package.json`) asks PyPI, npm and OSV.dev directly from the browser.

## Status

The three specs in `.kiro/specs/` (`core-analysis`, `orbit-scene`, `mcp-gate`) are implemented and all their tasks are closed. Input is `requirements.txt` and `package.json`, direct dependencies only. Built during Kiroween 2026 (from 25 November 2026).

Verified: the hooks ran with kiro-cli 3.8.1 (2 December 2026) and in Kiro IDE 1.5.37 (3 December 2026). In the IDE, with the project folder trusted and the window reloaded, `deps-gate` blocked `npm install request`, the agent quoted the deprecation evidence and the successor `got`, `package.json` stayed unchanged, and `report-on-stop` also ran. After you add or change hooks, or trust a folder, reload the IDE window (Developer: Reload Window); a window opened before the folder was trusted and not reloaded did not run the hooks. Details are in [docs/architecture.md](docs/architecture.md).

## Quick start

Requires Node 26.

```
npm ci
npm test
npm run build
```

The build writes `packages/web/dist/`. To open it, serve it over HTTP (the page uses relative asset paths):

```
npm exec -w packages/web -- vite preview
```

`npm run dev -w packages/web` starts the Vite dev server instead.

## Install-time gate

`gate` (`packages/gate/bin/gate.js`) checks the packages named in an install command. A package blocks when it is a wreck (an explicit registry signal, or presumed lost after long silence) or has known vulnerabilities for the pinned version. A package with no signal never blocks by itself.

Try the hook entry point by hand, using the recorded fixtures instead of the network:

```
echo '{"tool_name":"execute_bash","tool_input":{"command":"npm install request"}}' | NECROPOLIS_FIXTURES=1 node packages/gate/bin/gate.js hook-check; echo $?
```

This prints the evidence for `request` (an npm `deprecated` signal), suggests `got` with its source, and prints `2`. Exit code 2 means "block": it is the only exit code that stops a Kiro tool call. Exit code 0 allows the command. The gate never exits 1 from `hook-check`, and an internal error fails open with a note and exit 0. Without `NECROPOLIS_FIXTURES=1` the gate queries the registries and caches answers in `~/.cache/necropolis/` for 24 hours.

Other subcommands:

```
node packages/gate/bin/gate.js check npm request
node packages/gate/bin/gate.js check pypi nose@1.3.7 --json
node packages/gate/bin/gate.js audit path/to/requirements.txt
node packages/gate/bin/gate.js "pip install nose"
```

- `gate check <pypi|npm> <name>[@version]` checks one package.
- `gate audit <path>` audits a file named `requirements.txt` or `package.json`.
- `gate "<command line>"` checks the install commands inside a command line. The command line is parsed as text and never executed.

## MCP server

`necropolis-mcp` (`packages/mcp`) is a stdio server built on the official `@modelcontextprotocol/sdk`. It offers two tools:

- `check_package`: one PyPI or npm package; returns state, contamination, evidence with sources, and a suggested successor.
- `audit_manifest`: a `requirements.txt` or `package.json`, given as `content` or `path`; returns the audit result and a Markdown report.

It is registered in `.kiro/settings/mcp.json` as `necropolis-mcp` and started with `node packages/mcp/bin/necropolis-mcp.js`. `NECROPOLIS_FIXTURES=1` switches it to the recorded fixtures.

## Hooks

Both hooks live in `.kiro/hooks/` and call the gate.

| Hook | Event | Command | Effect |
| --- | --- | --- | --- |
| `deps-gate` | PreToolUse, matcher `shell` | `gate hook-check` | Blocks installs (`pip install`, `uv add`, `npm install`/`i`, `pnpm add`, `yarn add`) of wrecks and contaminated packages, and names a successor when one is known. |
| `report-on-stop` | Stop | `gate journal-entry` | Appends an entry to `docs/kiro-journal.md` (branch or commit read from `.git/HEAD`, changed spec task files, and files modified since the previous entry). It runs no program, not even git, and writes nothing when no file changed. |

Verified with kiro-cli 3.8.1 (2 December 2026):

- Hooks load only in the v3 engine. Scripted sessions need `--v3 --trust-workspace`. A v2 session skips the hook silently.
- Only exit code 2 blocks a tool call. `--trust-all-tools` does not bypass the hook.
- Kiro IDE 1.5.37 (3 December 2026): both hooks ran, with the folder trusted and the window reloaded. Reload the window (Developer: Reload Window) after adding or changing hooks or trusting a folder.

## Background audio

The optional Sound toggle (off by default) loads `packages/web/public/audio/theme.mp3`. This file is never committed, because `packages/web/public/audio/` is git-ignored. The toggle appears only when the file existed at build time. The GitHub Pages demo ships without audio. Before deployment, the owner supplies a file whose licence permits distribution.

## Data sources

- [PyPI JSON API](https://warehouse.pypa.io/api-reference/json.html)
- [npm registry](https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md)
- [OSV.dev](https://osv.dev/)

Public read-only APIs. No account and no backend required. The GitHub API is not used. Recorded responses for the tests and the sample are in `fixtures/`; successor suggestions come from `data/successors.json`, where each entry carries a source URL.

## Built with Kiro

- Three specs in `.kiro/specs/`: `core-analysis` (the engine), `orbit-scene` (the web page), `mcp-gate` (gate, hooks, MCP server).
- Four steering files in `.kiro/steering/`: `product`, `structure`, `tech` and `design-system`.
- Two hooks in `.kiro/hooks/`: `deps-gate` and `report-on-stop`.
- Property-based tests with fast-check for parsers, scoring, layout, rendering and the file cache, next to ordinary unit tests (`npm test` runs both).

[docs/provenance.md](docs/provenance.md) records who and what wrote each part. [docs/kiro-journal.md](docs/kiro-journal.md) is the journal that the `report-on-stop` hook appends to. The design is described in [docs/architecture.md](docs/architecture.md).

## Pre-existing work

None beyond the open-source libraries listed in `package.json` files and in [docs/third-party.md](docs/third-party.md).

## Provenance

Who and what wrote each part of this repository (the owner, the Kiro agent, and a general-purpose AI assistant that started kiro-cli sessions) is recorded in [docs/provenance.md](docs/provenance.md).

## Assets and licences

Code is licensed under AGPL-3.0-only (see `LICENSE`). Non-code assets in `packages/web/assets/` are licensed under CC BY-SA 4.0 (see `LICENSE-ASSETS.md`). Third-party fonts keep their own licences (SIL OFL 1.1), with licence texts in `LICENSES/`.

## Trademarks

The name "Necropolis" and the project logo are not covered by the source code or asset licences. You may say that your work is based on Necropolis, but you may not use the name or the logo for a modified version, product or service. See [`TRADEMARKS.md`](TRADEMARKS.md).

## Licence

Copyright (C) 2026 Piotr Kaczmarski. Licensed under the GNU Affero General Public License v3.0 only (SPDX: AGPL-3.0-only). See LICENSE.
