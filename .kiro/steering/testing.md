---
inclusion: manual
---

# Necropolis: Test Conventions

Observed in the existing tests. Follow them in new tests.

## Runner and layout

- Vitest, run per package with `npx vitest run` (script `npm test`). Type check with `npx tsc --noEmit` in the same package.
- Tests sit next to the code as `*.test.ts` under `src/`. Variants use a suffix: `.property.test.ts` (fast-check), `.fixture.test.ts` (recorded responses), `.acceptance.test.ts` (requirement-level checks).
- `packages/core`, `gate` and `mcp` run in the `node` environment. `packages/web` runs in `jsdom`.
- Every file starts with `// SPDX-License-Identifier: AGPL-3.0-only`. Imports of local modules use the `.js` extension.
- Test files cite the requirement they validate in a comment (for example `Validates: Requirements 7.2`).

## No network

- Tests never reach the network. Registry and OSV answers come from `fixtures/` (`fixtures/npm`, `fixtures/pypi`, `fixtures/osv`, plus sample manifests).
- `core` builds a fixture-backed fetch with `makeFixtureFetch` (`packages/core/src/sources/fixture-fetch.ts`). A URL without a fixture throws `FixtureNotFoundError`, so a test cannot fall through to the network.
- Tests inject a `node:fs` loader into `makeFixtureFetch` instead of relying on the default dynamic import. The repo root is resolved from `import.meta.url`.
- Gate and MCP tests that spawn the CLI or hook set `NECROPOLIS_FIXTURES=1` in the child environment (`env: { ...process.env, NECROPOLIS_FIXTURES: '1' }`). Gate and MCP also use a temporary cache directory, not `~/.cache/necropolis/`.

## Injected dependencies

- `core` receives `CoreDeps` (`fetch`, `clock`, `cache`). It uses no Node-only or DOM-only APIs.
- Clock: a fixed `{ now: () => CAPTURED_AT }`, where `CAPTURED_AT` is the `capturedAt` stamp of the fixtures. Never use the real time.
- Cache: an in-memory implementation of `Cache` (`get(url)`, `set(url, body, ttlMs)`).
- Concurrency and timing tests use `vi.fn` mock fetches that stay in flight until the test releases them (see `sources/concurrency.test.ts`: at most 6 in flight).
- Web cache tests clear `sessionStorage` in `beforeEach` and also cover the case where storage throws.

## Property-based tests

- Library: `fast-check` (pinned). Use `fc.assert(fc.property(...))` for parsers, scoring, layout, gate verdicts, file cache and URL safety.
- Set `numRuns` explicitly for properties that matter (the repo uses 300 to 1000).
- Properties must be deterministic in what they depend on: generate dates and offsets as arbitraries, do not read the clock.

## Web tests

- DOM output is built with plain DOM calls. `no-inner-html.test.ts` forbids `innerHTML`, so do not use it in tests of the web code either.
- The Manifest table must stay a full equivalent of the scene. Table and scene tests check the same facts.
