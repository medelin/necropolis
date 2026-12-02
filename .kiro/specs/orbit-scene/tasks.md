# Implementation Plan: orbit-scene

## Overview

Build the Necropolis web page in the npm workspace package `packages/web` (Vite, TypeScript, plain DOM and SVG, CSS animations only) on top of the pure engine `@necropolis/core`. The plan is ordered so that something demoable exists after every task:

1. Task 1 gives the thinnest end-to-end slice: the bundled sample audited in the browser and shown as a plain table. Steering is aligned and the core prerequisites are in place.
2. Task 2 publishes that slice on GitHub Pages.
3. Tasks 3 to 12 add live mode, the scene (layout, shapes, rings), the view toggle and summary, the Ship's log, the accessibility and motion pass, and the Markdown export.
4. Task 13 adds the optional Sound toggle (a git-ignored theme file, off by default).
5. Task 14 holds the optional extras.

Conventions for every task:

- New source files start with `// SPDX-License-Identifier: AGPL-3.0-only`.
- Tests never touch the network. They use the recorded fixtures in `fixtures/`, either through the core fixture adapter or through a stub `FetchFn` that serves fixture bodies and throws an error naming the URL for anything else.
- `safeLink` (links) and the `el`/`svgEl`/text helpers in `src/dom.ts` (all registry text) are the only way registry-derived data reaches the DOM. `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` and `DOMParser` are banned in `packages/web/src`.
- Each task ends with `npm test` (root script, runs all workspaces) and `npm run build` (web build) passing.
- Dependencies are limited to MIT, ISC, BSD and Apache-2.0 licences and are listed in `docs/third-party.md`.
- Sub-tasks marked `*` are optional. Tests for the security properties (Property 7 and 8, the static check), Property 1, Property 2, Property 3, Property 5 and Property 9 (including the "nothing loads before the press" and "no audio tracked by git" checks) are not optional.

## Tasks

- [ ] 1. End-to-end slice: sample audit shown as a plain table
  - [x] 1.1 Align steering files and `.gitignore` with `packages/web`
    - `.kiro/steering/structure.md`: replace the `web/` line with `packages/web/  index.html, src/, styles/, assets/ (fonts/, img/, ASSETS.md), public/ (audio/, git-ignored)`, name `packages/web` alongside `mcp` and `gate` in the import-rules sentence, and change the asset-rules path `web/assets/ASSETS.md` to `packages/web/assets/ASSETS.md`
    - `.kiro/steering/design-system.md`: change only the front matter `fileMatchPattern` from `web/**` to `packages/web/**`; leave the body unchanged
    - `.gitignore`: add an explicit `packages/web/dist` line and an explicit `packages/web/public/audio/` line; confirm no line ignores `.kiro` or a subfolder
    - Do this before any file is created under `packages/web`
    - _Requirements: 1.4, 1.5, 1.6, 1.7_

  - [x] 1.2 Add the core prerequisites the web package needs
    - `packages/core/src/index.ts`: re-export `safeRegistryUrl`, `makeFixtureFetch`, `FixtureNotFoundError`, the `FixtureLoader` type, `successorsFromJson` and `loadSuccessors`
    - `packages/core/src/sources/types.ts` and `audit.ts`: add optional `successors?: unknown` to `CoreDeps` and call `loadSuccessors(deps.successors)` so a browser host can inject the parsed `data/successors.json`
    - `packages/core/src/scoring/scorer.ts` and `audit-schema.json`: add `advisoryCount: number` to `ScoredPackage` (0 when no pinned version), set from the advisory list the scorer already has; keep the ring-count mapping unchanged
    - Add core tests next to the code: audit with injected successors yields a successor; `advisoryCount` matches the advisory list and the schema accepts it; existing core tests still pass
    - No Node-only or DOM-only API enters `core`
    - _Requirements: 1.2, 1.3, 2.7, 5.1, 7.8, 17.1_

  - [x] 1.3 Scaffold the `packages/web` workspace package
    - Root `package.json`: add `packages/web` to `workspaces`; add scripts `test` (`npm test --workspaces --if-present`) and `build` (`npm run build -w packages/web`)
    - Create `packages/web/package.json` (name `@necropolis/web`, private, type module, scripts `dev`, `build`, `test`; dependency `@necropolis/core`), `tsconfig.json` (strict, ES2022, DOM lib, Vite client types), `vite.config.ts` (`base: './'`, `server.fs.allow` includes the repo root so `fixtures/` and `data/` can be imported), `vitest.config.ts` (jsdom environment, tests next to code)
    - Create `packages/web/index.html` with a placeholder heading, `src/main.ts` that mounts `src/app.ts` (a stub is fine), and the empty `styles/` and `assets/` folders
    - Install `vite`, `vitest@2.1.9`, `jsdom`, `fast-check@3.22.0` and `typescript` locally as dev dependencies
    - Create `docs/third-party.md` listing each dependency with its licence (all MIT, ISC, BSD or Apache-2.0)
    - Add one smoke test that imports `@necropolis/core` and checks `config.ADRIFT_MONTHS === 24`
    - _Requirements: 1.1, 1.2, 1.8, 1.9, 1.10, 16.2_

  - [x] 1.4 Implement the safe DOM helpers in `packages/web/src/dom.ts`
    - Export `el`, `svgEl` (via `createElement` / `createElementNS`; text through `textContent`, attributes through `setAttribute`) and `safeLink(label, url)` exactly as in the design: an `<a>` only when core `safeRegistryUrl(url)` returns an href, with `rel="noopener noreferrer"` and the canonical href; otherwise a text node holding the label
    - Export a `text(value)` helper (text node) so no caller needs another path for registry text
    - _Requirements: 17.1, 17.3, 17.4, 17.5, 17.6, 17.7, 17.9, 18.1, 18.2, 18.3_

  - [x] 1.5 Write property test for link safety
    - **Property 7: Link safety**
    - Generate hostile and clean URL strings with fast-check (`javascript:`, mixed-case `JaVaScRiPt:`, `data:`, `file:`, `//host`, relative paths, `ftp:`, whitespace and control characters, arbitrary strings, `undefined`) and assert the anchor or plain-text outcome from the design sketch
    - Add example cases from the design (`https://example.org/a` becomes an anchor; the seven rejected inputs become text)
    - File: `packages/web/src/dom.test.ts`
    - **Validates: Requirements 17.1–17.9**

  - [x] 1.6 Write property test for inert registry text and the static source check
    - **Property 8: Registry text is inert**
    - Generate hostile strings (`<img src=x onerror=alert(1)>`, `<script>`, quotes, `&`, random mixes of `<>&"'`) and render them with `el`, `svgEl` and `text`; assert the text appears literally, the element-tag multiset equals that of a benign render, and no `on*` attribute exists. Extended to scene, Ship's log, warnings and summary in tasks 8 and 9
    - Add `no-inner-html.test.ts`: read every non-test `*.ts` file under `packages/web/src` and fail on `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` or `new DOMParser`
    - Files: `packages/web/src/dom-inert.test.ts`, `packages/web/src/no-inner-html.test.ts`
    - **Validates: Requirements 18.1–18.6**

  - [x] 1.7 Implement sample mode and the plain Manifest table
    - `src/modes.ts`: `sampleDeps()` returns a fetch built with `makeFixtureFetch(loader)` where `loader` uses `import.meta.glob('../../../fixtures/**/*.json')` (lazy, bundled at build time), a fixed clock at `SAMPLE_CAPTURED_AT`, a no-op cache, and `successors` from the imported `data/successors.json`. Do not set `fixtureMode`
    - `src/sample.ts`: import `fixtures/sample-requirements.txt` and `fixtures/sample-package.json` with `?raw`; run `audit` for both manifests and merge into one `AuditResult` (summed summary, concatenated packages and warnings)
    - `src/table/table.ts`: `renderTable(result)` builds a semantic `<table>` with `<th scope>` header cells and the columns Package, Ecosystem, Pinned version, State, Last release, Signals, Advisories, Successor. Show "—" for no pin and "no signal" for no release date. The Successor cell shows the name as `safeLink(name, source_url)`. Package names are plain text for now (the Ship's log button arrives in task 9). Rows follow the Scene order: contaminated first, then alphabetical by name
    - `src/app.ts`, `index.html`: the link "Try the ghost fleet sample", the Capture_Date text, the warnings list, and the table below. No styling beyond browser defaults
    - `npm run build` bundles the fixtures and sample manifests into `dist/`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 13.10, 16.3, 17.1, 18.1_

  - [x] 1.8 Write tests for sample mode and the table
    - **Property 5: Sample mode is offline-safe**
    - Replace `globalThis.fetch` with a function that fails the test, run the sample scan, and assert no call happens; assert a URL without a fixture fails with a `FixtureNotFoundError` that names the URL
    - Assert `SAMPLE_CAPTURED_AT` equals the newest `capturedAt` among the fixture files (read with `node:fs` in the test) so the constant cannot drift
    - Assert the table has one row per package, `nose` is a wreck, `pycrypto` is contaminated, the columns match the spec, hostile package names and successor URLs render as text (reuse the Property 7 and 8 generators)
    - Files: `packages/web/src/sample.test.ts`, `packages/web/src/table/table.test.ts`
    - **Validates: Requirements 2.3, 2.4, 2.6, 2.7, 5.1–5.6, 17.8, 18.5**

- [x] 2. Publish the slice on GitHub Pages
  - [x] 2.1 Add the Pages workflow `.github/workflows/pages.yml`
    - Trigger on push to the default branch and on manual dispatch; `permissions: contents: read, pages: write, id-token: write`
    - Steps: checkout, setup-node 26, `npm ci`, `npm test`, `npm run build`, `actions/upload-pages-artifact` with path `packages/web/dist`, `actions/deploy-pages`
    - No secret, token or credential beyond the built-in `GITHUB_TOKEN` permissions
    - _Requirements: 16.5, 16.6, 16.7_

  - [x] 2.2 Write the build and deployment checks
    - Assert `vite.config.ts` sets `base: './'`
    - Run a Vite build to a temporary directory and assert `index.html` references only relative asset URLs (no leading `/`), and the fixtures, sample manifests and successors data are part of the output
    - Assert the workflow deploys `packages/web/dist` and contains no `secrets.` reference; assert neither the workflow nor `.kiro/settings/mcp.json` contains a token-like string
    - Assert `packages/web/src` and the build output reference no AI service host
    - File: `packages/web/src/build.test.ts`
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.8_

- [x] 3. Live mode: own manifest, caching and failure handling
  - [x] 3.1 Implement `src/clock.ts` and `src/cache.ts`
    - `clock.ts`: system clock implementing the core `Clock`
    - `cache.ts`: `makeSessionCache()` implements the core `Cache` with an in-memory `Map` and a `sessionStorage` mirror keyed by URL, 24-hour TTL checked against the injected clock (an entry 24 hours old or older counts as absent), memory-only when `sessionStorage` throws, with no user-facing error
    - _Requirements: 4.5, 4.6, 4.7, 4.8_

  - [x]* 3.2 Write unit tests for the session cache
    - Fresh entry returned without fetching; entry at exactly 24 h is absent; entry at 23 h 59 min is returned; `sessionStorage` mirror is written and read; a throwing `sessionStorage` falls back to memory silently
    - File: `packages/web/src/cache.test.ts`
    - _Requirements: 4.5, 4.6, 4.7, 4.8_

  - [x] 3.3 Implement live-mode input and scanning
    - `src/modes.ts`: add `liveDeps()` (global `fetch`, system clock, session cache, successors JSON)
    - `src/input.ts`: `detectKind(fileName | undefined, text)` (file name first; for pasted text, content that parses as a JSON object is `package.json`, anything else `requirements.txt`) and `readManifestInput()` for the file input and the text area
    - `src/app.ts`, `index.html`: file input (accepts `requirements.txt` and `package.json`), text area, "Scan the orbit" button, a scan-in-progress status (`role="status"`), a warnings region below the header listing every core warning, a message asking for a manifest when none is given (no request issued), and an empty Manifest when no entries are recognised
    - When every package comes back `unknown` after a live scan, show a notice that suggests the sample. Manifest text is sent nowhere except through the core registry calls
    - Requests go only to the PyPI, npm and OSV.dev endpoints; the GitHub API is never called
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 4.3, 4.4, 4.9, 18.6_

  - [x]* 3.4 Write unit tests for input handling
    - `detectKind` for file names and for pasted JSON object, JSON array, plain text and empty text; empty input shows the message and issues no request; zero recognised entries shows the warnings and a table with no rows; the progress status is present while a scan runs
    - File: `packages/web/src/input.test.ts`
    - _Requirements: 3.4, 3.5, 3.6, 3.8, 3.9_

  - [x]* 3.5 Write live-mode integration tests with a stub fetch
    - Stub `FetchFn` serves fixture bodies and records calls. Assert at most 6 requests in flight at any moment, a manifest of 160 packages produces the 150-package audit plus the warning "Omitted 10 packages (limit 150)", one failing package becomes `unknown` while the others keep their states, all requests failing shows every package as no signal and the sample notice, a second scan within 24 h issues no new requests, and every requested URL belongs to the three allowed hosts
    - File: `packages/web/src/live.test.ts`
    - _Requirements: 3.10, 4.1, 4.2, 4.3, 4.4, 4.5, 4.9_

- [x] 4. Checkpoint - Ensure all tests pass
  - Run `npm test` and `npm run build`. Ensure all tests pass, ask the user if questions arise.

  - [x] 4.1 Bugfix: schema loading in the built bundle
    - Found by running the built page in a real browser: "Try the ghost fleet sample" showed "The sample could not be read." because `validate.ts` ran `import(new URL('./audit-schema.json', import.meta.url).href, { with: { type: 'json' } })`, which Vite rewrote to an inlined `data:application/json` URL that browsers refuse to import. Node and vitest accept it, so no test caught it
    - `packages/core/src/validate.ts`: replace the runtime import with a static `import auditSchema from './audit-schema.json' with { type: 'json' }`
    - `packages/core/src/successors/lookup.ts`: same fix for `data/successors.json` (static import; `loadSuccessors()` without a source uses it)
    - `packages/core/src/sources/fixture-fetch.ts`: remove the default loader (a runtime `import()` of a computed file URL). `makeFixtureFetch(loader)` now requires a loader. Add optional `fixtureLoader` to `CoreDeps`; `makeClientDeps` throws if `fixtureMode` is set without it. `packages/gate/src/node-deps.ts` supplies a `node:fs` loader in fixture mode
    - Add `resolveJsonModule` to the `core` and `gate` tsconfigs
    - `packages/web/src/app.ts`: `console.error` the caught error in the three catch blocks, keeping the user-facing messages
    - `packages/web/src/build.test.ts`: build with Vite to a temporary directory and fail if the output JavaScript has an `import(` of a `data:` URL or of anything other than a chunk the build emitted (string literals in fixture data are ignored); a second test checks the checker itself
    - Chosen approach: static JSON import with an import attribute. It works in the Vite build (bundled), in vitest and in plain `node` on `.ts` (the gate); a schema in a `.ts` module was not needed
    - _Requirements: 1.2, 2.1, 16.3_

  - [x] 4.2 Bugfix: `#sample` fragment on first load and on `hashchange`
    - Reported by the owner: opening `https://medelin.github.io/necropolis/#sample` renders nothing on first load, while clicking "Try the ghost fleet sample" works. `packages/web/src/app.ts` must run the sample scan on first load when `location.hash` is `#sample`, and again on `hashchange` to `#sample`, through the same code path as the link click
    - `packages/web/src/build.test.ts`: with `base: './'` kept (site served under `/necropolis/`), assert that every sample asset the bundle needs (fixture chunks, sample manifests, successors data) is present in the output and referenced by a relative URL, so it is reachable under a sub-path; then load the built `index.html` in jsdom with `#sample` and assert the 30-row sample renders
    - _Requirements: 2.2, 2.8, 16.2, 16.3_

- [x] 5. Scene layout and a first scene (labelled placeholders)
  - [x] 5.1 Implement `src/scene/layout.ts`
    - Export `objectOrder`, `checksum`, `BandModel`, `SceneObject` and `layout(result, variant)` with variant `'wide'` (ViewBox 1600 by 900) and `'narrow'` (390 units wide, stacked labelled grids, height derived from the object counts)
    - Label fit (correction): bands of up to 60 objects prefer columns at least `FULL_LABEL_PITCH` (144) wide; each `SceneObject` carries `labelChars` and `labelLines`; the wide viewBox keeps a 30-unit label reserve at the bottom
    - Contaminated packages first, then alphabetical; slots derived from the band's object count plus a small offset from the name checksum; 56 px objects, 32 px when a band holds more than 60; no runtime physics or collision solver
    - Bands: In formation (`alive`), Adrift, Wreck (graveyard orbit, centre, most space), No signal (separate row); empty bands keep their label and a count of 0
    - _Requirements: 8.1, 8.2, 8.6, 9.1, 9.2, 9.5, 9.6, 9.7, 9.8, 10.2_

  - [x] 5.2 Write property test for placement
    - **Property 1: Placement never overlaps and never leaves the viewBox**
    - Arbitrary `AuditResult` with 0 to 150 packages and random states and contamination flags, for both variants: no two objects overlap, every object (including its 44 px hit area) lies inside the variant's viewBox, and two calls with the same input return identical positions. Extended (correction): names up to 40 characters, every state with its longest label line, and no two labels visible at rest overlap (width = characters × `LABEL_CHAR_WIDTH` = 8, see design) and each lies inside the viewBox; the 30-package sample is checked in `scene/labels.test.ts`
    - File: `packages/web/src/scene/layout.property.test.ts`
    - **Validates: Requirements 9.3, 9.4, 9.5, 10.1, 10.2**

  - [x]* 5.3 Write unit tests for ordering and sizes
    - Contaminated-first ordering; 60 objects stay at 56 px and 61 drop to 32 px; the checksum offset is deterministic and bounded; band assignment per state; hit area of at least 44 px
    - File: `packages/web/src/scene/layout.test.ts`
    - _Requirements: 9.1, 9.2, 9.6, 9.7_

  - [x] 5.4 Implement `src/scene/scene.ts` with placeholder objects and mount it
    - `buildScene(result, variant)` returns an SVG built with `svgEl`: viewBox, band labels with counters at the left, a dark planet arc with a thin glow, and one `<g role="button" tabindex="0">` per package with the package name as text and a `<title>` tooltip, in tab order band by band
    - `src/app.ts`: render the scene above the table after each scan; choose the variant with `matchMedia('(max-width: 640px)')` and re-render from the same `AuditResult` when it changes, without re-running the audit
    - _Requirements: 7.1, 7.2, 7.11, 8.1, 8.2, 8.3, 8.6, 13.1, 13.2, 18.1, 18.2_

  - [x]* 5.5 Write unit tests for the scene skeleton
    - One object per package; counters equal the audit summary; empty bands show 0; tab order runs formation, adrift, wreck, no signal; hostile names appear literally and add no elements
    - File: `packages/web/src/scene/scene.test.ts`
    - _Requirements: 7.2, 8.2, 8.6, 13.2, 18.5_

- [x] 6. Object shapes, wording and contamination rings
  - [x] 6.1 Add colour tokens, fonts and asset records
    - `packages/web/styles/tokens.css` with the CSS custom properties of `design-system.md`, and `styles/fonts.css` with `@font-face` rules; import both from `src/main.ts`
    - Bundle Cinzel and IBM Plex Mono (SIL OFL 1.1) as local files in `packages/web/assets/fonts/`, never loaded from a third-party server; add the licence texts to `LICENSES/`; add every asset to `packages/web/assets/ASSETS.md` (tool or source, date, prompt, licence); note the fonts in `docs/third-party.md`
    - If the font files cannot be obtained from the official upstream sources, stop and report instead of substituting another font
    - _Requirements: 7.12, 7.13, 16.9_

  - [x] 6.2 Implement `src/wording.ts`
    - Pure functions over `ScoredPackage`: `stateLabel`, `releasePhrase` ("silent since 2021", "last release 2015", "presumed lost", "no signal"), `advisoryPhrase` ("3 advisories", "no advisories"), `describe` ("nose, wreck, last release 2 June 2015, no advisories") and `displayName(name, max = 16)` (truncate above `max` characters with an ellipsis, `max` being the slot label width; the full name stays available), plus `advisoryCountPhrase` ("1 advisory", "2 advisories")
    - Use `wreckReason` to separate explicit signals from presumption; read the 24 and 48 month limits only from core `config`
    - "dead" appears only for a package whose `wreckReason` is `deprecated`, `yanked` or `inactive`
    - _Requirements: 7.11, 13.3, 15.1, 15.2, 15.3, 15.4, 15.6, 15.8_

  - [x] 6.3 Write property test for wording
    - **Property 3: Wording — evidence, not verdicts**
    - Arbitrary states, ages and signal combinations: the word "dead" never appears in any string from `wording.ts` unless an explicit signal exists; age-only cases give "silent since <year>" or "presumed lost"; unknown gives "no signal"
    - File: `packages/web/src/wording.test.ts`
    - **Validates: Requirements 15.2, 15.3, 15.4, 15.5, 15.6**

  - [x] 6.4 Draw the state shapes in `src/scene/shapes.ts` and use them in the scene
    - `buildShip(pkg, obj)` returns the object group: alive (whole ship, two `--running` lights, `--engine` glow, last release year label), adrift (`--drift` hull rotated 20 to 35 degrees by name checksum, no lights, no engine, "silent since <year>"), wreck with explicit signal (hull broken in two, three debris pieces, buoy plate with `--spectre` glow, "last release <year>"), wreck presumed (dashed outline, "presumed lost"), unknown (probe outline with "?", "no signal")
    - Every fill and stroke uses the design tokens; labels are 13 px or larger; the name is truncated with `displayName` to the slot label width (`labelChars` from the layout) and the release and advisory lines are drawn only when they fit whole (`labelPlan`), the `<title>` tooltip and `aria-label` carry the full name and `describe()`
    - `scene.ts` replaces the placeholders with `buildShip`
    - _Requirements: 7.3, 7.4, 7.5, 7.6, 7.7, 7.10, 7.11, 7.12, 7.14, 13.1, 13.3, 18.2_

  - [x]* 6.5 Write unit tests for shapes
    - One distinct shape signature and text label per state; presumed wrecks have a dashed outline; rotation stays within 20 to 35 degrees and is deterministic; no fill or stroke outside the token set; font size at least 13 px; hostile names stay text
    - File: `packages/web/src/scene/shapes.test.ts`
    - _Requirements: 7.3–7.7, 7.10, 7.12, 7.14_

  - [x] 6.6 Add contamination rings and the advisory badge
    - In `shapes.ts` an overlay builder draws `--hazard` rings (0 for 0 advisories, 1 for 1 to 2, 2 for 3 to 5, 3 for 6 or more) and a badge with `advisoryCount` and the label "1 advisory" / "<N> advisories" (singular and plural through `advisoryCountPhrase`; unit test for counts 1, 2 and 3), on any state; `scene.ts` applies it when `contaminated` is true
    - _Requirements: 7.8, 7.9, 7.10_

  - [x]* 6.7 Write property test for ring counts
    - **Property 4: Ring count mapping**
    - Arbitrary packages and advisory counts: rendered rings are 1, 2 or 3 exactly for 1 to 2, 3 to 5 and 6 or more advisories, none for 0, and the badge text equals the count
    - File: `packages/web/src/scene/rings.test.ts`
    - **Validates: Requirements 7.8, 7.9**

- [x] 7. Checkpoint - Ensure all tests pass
  - Run `npm test` and `npm run build`. Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Header, view toggle, summary and equivalence
  - [x] 8.1 Implement the header, view toggle and skip link
    - `src/view.ts`: View_Toggle between Scene and Manifest_View with `aria-pressed`/current state, choice stored in `localStorage` and restored on load, switching shows and hides the views without re-running the audit
    - `index.html`, `styles/layout.css`: header with logo, file input, "Scan the orbit", View_Toggle and the Motion toggle slot (control arrives in task 10), all visible at 1280 px and 390 px; "Skip to table view" is the first focusable element, shows the Manifest_View and moves focus to it
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 10.5_

  - [x] 8.2 Implement the text summary and announcement
    - `src/summary.ts`: build "15 packages: 9 in formation, 3 adrift, 3 wrecks, 2 contaminated" from `AuditResult.summary` and place it above the scene in an `aria-live` region updated after each scan; counters in the scene come from the same summary
    - _Requirements: 5.8, 8.4, 8.5, 18.6_

  - [x] 8.3 Write property test for scene and table equivalence
    - **Property 2: Scene/table equivalence**
    - Arbitrary `AuditResult`: the set of (name, state, contaminated, advisoryCount) tuples read from the scene and from the table equals the set derived from `result.packages`; band counters and the summary text equal `result.summary`; table row order equals scene order
    - File: `packages/web/src/equivalence.property.test.ts`
    - **Validates: Requirements 5.6, 5.7, 5.8**

  - [x]* 8.4 Write unit tests for the view toggle
    - Choice persists across a reload; the audit function is not called on toggle; the skip link is first in tab order and moves focus; state is exposed to assistive technology
    - File: `packages/web/src/view.test.ts`
    - _Requirements: 6.2–6.7_

  - [x]* 8.5 Write unit tests for the summary
    - Exact text for sample counts; the live region updates after a scan; zero-package result reads correctly
    - File: `packages/web/src/summary.test.ts`
    - _Requirements: 8.4, 8.5_

- [x] 9. Ship's log evidence dialog
  - [x] 9.1 Implement `src/shipslog.ts` and `styles/shipslog.css`
    - `openShipsLog(pkg, opener)` builds a dialog (`role="dialog"`, accessible name that includes the package name) listing every evidence item (fact text, `safeLink` to the source URL, observed-at time), the epitaph exactly as core produced it, and the successor name with a `safeLink` to its source URL, presented as a suggestion with no replace action
    - Focus trap while open; Escape closes and returns focus to the opener; slides in from the right, from the bottom at 390 px width; positioned so the selected object stays uncovered
    - _Requirements: 10.3, 10.4, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 17.1, 17.2, 17.3, 17.4, 17.6, 17.7, 18.1_

  - [x] 9.2 Open the Ship's log from the scene and the table
    - Scene objects open it on click, Enter and Space; in the Manifest the package name becomes a button that opens it; the opener is remembered for focus return
    - Files: `src/scene/scene.ts`, `src/table/table.ts`, `src/app.ts`
    - _Requirements: 5.10, 11.1, 11.7_

  - [x] 9.3 Write the site-level link-safety test
    - **Property 7: Link safety** (site level)
    - Render the Ship's log and the Manifest for an `AuditResult` whose evidence and successor URLs come from the hostile generator; every `a[href]` in the document has `href` equal to `safeRegistryUrl(input)` and `rel="noopener noreferrer"`, and rejected URLs leave the label as plain text
    - File: `packages/web/src/shipslog.links.test.ts`
    - **Validates: Requirements 17.1–17.9**

  - [x] 9.4 Write the site-level injection test
    - **Property 8: Registry text is inert** (site level)
    - Hostile strings in names, versions, deprecation messages, evidence facts, epitaph parts and warnings, rendered through scene, table, Ship's log, warnings region, summary, tooltips and `aria-label` values: tag counts equal the benign render, no `on*` attributes, text appears literally
    - File: `packages/web/src/inject.property.test.ts`
    - **Validates: Requirements 18.1–18.6**

  - [x]* 9.5 Write unit tests for the dialog
    - Dialog role and name; every evidence item has fact, link and time; epitaph shown verbatim; successor shown without a replace action; focus trap; Escape restores focus to the opener
    - File: `packages/web/src/shipslog.test.ts`
    - _Requirements: 11.2–11.9_

- [ ] 10. Accessibility and motion
  - [x] 10.1 Implement keyboard navigation and focus styling in `src/a11y.ts`
    - Arrow keys move focus to the adjacent object in a band and across bands at the edge; `aria-label` on each object comes from `describe()`; 3 px `--running` focus ring on every interactive element in `styles/a11y.css`; every control has a visible label or an accessible name; the scan announcement reaches the live region
    - _Requirements: 13.3, 13.4, 13.5, 13.6, 13.9_

  - [x] 10.2 Implement motion control and the CSS animations
    - `src/motion.ts`: Motion toggle with `aria-pressed`, stored in `localStorage`; `prefers-reduced-motion: reduce` forces motion off whatever the toggle says; when off, every animation stops and objects show their final state
    - `styles/motion.css`: CSS-only animations with the design-system durations (fleet lights 2.4 s, engines 3 s, drifting hull plus or minus 6 degrees 40 s, debris 30 s, contamination rings 3.6 s), gated by the `--motion` custom property
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5_

  - [x]* 10.3 Write property test for keyboard completeness
    - **Property 6: Keyboard completeness**
    - For arbitrary results, every scene object is reachable by Tab in band order, opens the Ship's log with Enter and Space, and Escape returns focus to it; arrow keys never leave focus on a non-object
    - File: `packages/web/src/keyboard.property.test.ts`
    - **Validates: Requirements 11.1, 11.7, 13.1, 13.2, 13.4, 13.6**

  - [x]* 10.4 Write tests for contrast, flashing and vocabulary
    - Compute the contrast ratio of every text and background token pair used by the CSS and assert at least 4.5; assert no animation duration is under 1 s (nothing flashes more than 3 times per second); scan rendered copy for film, game and trademark terms and for "dead" outside explicit signals
    - File: `packages/web/src/a11y-static.test.ts`
    - _Requirements: 13.7, 13.8, 14.1, 15.5, 15.7_

  - [x]* 10.5 Write unit tests for motion and arrow navigation
    - Toggle off stops animations and persists; reduced-motion overrides an "on" toggle; arrow keys move within and between bands
    - File: `packages/web/src/motion.test.ts`
    - _Requirements: 13.4, 14.2–14.5_
  - [x] 10.6 Bugfix: visual defects seen in a real browser (1640 px, deployed 30-package sample at `#sample`)
    - Reproduced on https://medelin.github.io/necropolis/#sample at 1640 px; fixes apply to both variants (`wide` and `narrow`) in `layout.ts`, `scene.ts`, `shapes.ts` and `styles/`
    - (1) Label overlap: the label block (name, release phrase, advisory phrase) starts below the object's full extent including its largest ring, with a small gap (e.g. "certifi", "cryptography", "jinja2" must not be struck through by rings or sit on the hull)
    - (2) First-row clipping: every object's full extent (hull, rings, advisory badge, buoy plate) plus its label block lies inside its band and inside the viewBox; extend Property 1 to this full extent
    - (3) Row pitch inside a band is at least object extent + label block height + gap, so second-row objects never overlap the first row's advisory line (In formation and Wreck bands)
    - (4) Band heights follow their content: distribute rows over the band height or size bands by row count with a minimum height; the Graveyard orbit (Wreck) reads as the main band just above the planet arc; no near-empty Adrift band, no cramped 12-wreck band
    - (5) The scene fits the content width: no horizontal scroll and no cut-off right border at 1640, 1280 and 390 px
    - (6) Input area: the "Or paste a manifest" label sits above the text area, the text area is about 4 rows high, and the sample link, file input, paste area and scan button read as one visual group
    - (7) Owner feedback (2 Dec, 15:00): the top of the object graphics is cut off near the "In formation" label and the graphics should sit lower. Reproduce for viewports 1366x768, 1440x900, 1920x1080 and 390 px wide; check viewBox, padding, overflow, and header/summary overlap; add top padding so the first row sits clearly below the band's top edge and clear of header, summary and input block
    - Tests (geometry assertions on the produced SVG, both variants, next to the code, e.g. `scene/layout.property.test.ts`, `scene/extent.test.ts`, `scene/scene.geometry.test.ts`): label block top >= object extent bottom (with ring) + gap; extent boxes of all objects inside their band and the viewBox; row pitch bound; band heights follow row counts and Wreck is the tallest band for the sample; scene width equals the content width and no element exceeds the viewport width at 1280 and 390 px; the 4-row text area with its label above; for the viewport sizes of item 7, bounding boxes of all scene objects stay inside the scene viewport and do not intersect the header or the input/summary block. Every existing property (no overlap, determinism, scene/table equivalence) stays valid
    - If a fix cannot be done as specified, stop and report exactly what and why
    - _Requirements: 7.8, 7.9, 9.3, 9.4, 9.5, 10.1, 10.2, 10.5_

  - [x] 10.7 Add the "How it works" explainer (spec first)
    - First update the spec: `requirements.md` gets a new requirement (next free number) with EARS acceptance criteria; `design.md` gets a design note; this task is the matching task. Spec and code must match
    - Content (plain English, compact, real text in the DOM, not inside the SVG): what you provide (your `requirements.txt` or `package.json`, or the ghost fleet sample; direct dependencies only; nothing is uploaded anywhere except the lookups to the public registries); what each object means (ship in formation = released within 24 months; drifting hull = silent for 24+ months; wreck = an explicit registry signal such as deprecated, yanked or Inactive, or presumed lost after 48+ months of silence; contamination rings = known vulnerabilities for the pinned version, more rings for more advisories; probe with "?" = no signal); where the evidence comes from, with links through `safeLink` (PyPI https://pypi.org, npm https://www.npmjs.com, OSV.dev https://osv.dev); "evidence, not a verdict": every state comes with facts, sources and the time observed, and "dead" is used only with an explicit registry signal, as in product.md (never "wreck = dead")
    - Do NOT mention the Kiro hook or `deps-gate` in the explainer (owner's decision). Month thresholds come from core `config`, not literals
    - Always reachable: a `<details>` section or a section below the input area, with a header link to it; keyboard reachable; styled with the design-system tokens; built with `el`/`text`/`safeLink` only
    - Tests: section present in the DOM, links pass `safeRegistryUrl` and carry `rel="noopener noreferrer"`, thresholds equal `config` values, no "deps-gate"/"hook" text, the vocabulary test (10.4) still passes
    - _Requirements: 20.1–20.10, 15.1, 15.2, 15.3, 15.8, 17.1, 17.3_

- [x] 11. Checkpoint - Ensure all tests pass
  - Run `npm test` and `npm run build`. Ensure all tests pass, ask the user if questions arise.

- [ ] 12. Markdown report export
  - [x] 12.1 Implement `src/report.ts`
    - `copyReport(result)` writes `renderMarkdown(result)` unmodified to the clipboard; on denial it falls back to a selectable text area with a copy command, and on a second failure shows the Markdown in a dialog for manual copy (text set via `textContent`)
    - _Requirements: 12.3, 12.5, 12.6, 18.6_

  - [x] 12.2 Wire the "Copy report" button
    - `src/app.ts`, `index.html`: button disabled until an audit result is shown, enabled afterwards; a non-modal status message confirms a successful copy
    - _Requirements: 12.1, 12.2, 12.4_

  - [x]* 12.3 Write unit tests for the export
    - Clipboard receives exactly the core `renderMarkdown` output; the button is disabled with no result; the fallback chain runs in order; hostile names in the fallback dialog stay text
    - File: `packages/web/src/report.test.ts`
    - _Requirements: 12.1–12.6, 18.6_

- [ ] 13. Sound toggle (optional theme track, git-ignored file)
  - [x] 13.1 Implement the Audio_Flag, the Sound_Toggle and its styles
    - `packages/web/vite.config.ts`: export the config as a function of a base directory; compute `existsSync(resolve(baseDir, 'public/audio/theme.mp3'))` and inject it with `define: { __NECROPOLIS_AUDIO__: JSON.stringify(exists) }`; no `import.meta.glob`, no runtime probe
    - `packages/web/src/env.d.ts`: `declare const __NECROPOLIS_AUDIO__: boolean`
    - `packages/web/src/sound.ts`: `mountSoundToggle(header, deps)` as in the design. With the flag false it returns `undefined`, adds nothing to the DOM, creates no audio element, makes no request and writes no console message. With the flag true it adds a native `<button type="button">` with the text "Sound" and `aria-pressed`, state key `localStorage['necropolis.sound']` (`"on"` / `"off"`, absent means off, storage errors tolerated), a stored `"on"` renders pressed but starts nothing, the audio element is created only inside the press handler from `new URL('audio/theme.mp3', baseURI)` with `loop = true` and `volume = 0.4`, an off press pauses, and a `play()` rejection or `error` event returns the toggle to off, stores `"off"` and calls `announce("Sound is unavailable.")` (non-modal status region). The module imports nothing from `motion.ts` and does not read `prefers-reduced-motion`
    - `src/app.ts`, `index.html`, `styles/layout.css`, `styles/a11y.css`: mount the toggle in the header from `__NECROPOLIS_AUDIO__` only, reuse the non-modal status region, use the shared 3 px `--running` focus ring, and add no animation to the control; the header still fits at 1280 px and 390 px
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10, 19.11, 19.12, 19.13, 19.14, 19.15, 19.16, 10.5_

  - [x] 13.2 Keep the audio file out of the repository and document the path
    - `.gitignore`: verify that the line `packages/web/public/audio/` exists (added in task 1.1); change nothing else, and do not ignore `.kiro` or any subfolder
    - `packages/web/assets/ASSETS.md` and the root `README.md`: state the path `packages/web/public/audio/theme.mp3`, that the file is never committed, that the Pages demo ships without audio, and that the owner supplies a file whose licence permits distribution before it is deployed; add an `ASSETS.md` entry for the file only if such a file is ever added
    - Do not add any audio file to the repository
    - _Requirements: 19.17, 19.18, 19.19, 1.7_

  - [x] 13.3 Write the sound tests
    - **Property 9: Sound is user-initiated and independent of motion**
    - `packages/web/src/sound.test.ts` with a stub `createAudio`, a stub storage and a `fetch` that fails the test when called. Cases: flag false gives no control, no `createAudio` call and no console output; flag true gives the control named "Sound" with `aria-pressed="false"` on empty storage; after mount (including with a stored `"on"`) `createAudio` and `fetch` were not called and no probe request was made; the first press creates the audio once with a URL ending `audio/theme.mp3`, `loop === true`, `volume === 0.4`, and calls `play()`; each change writes `necropolis.sound`; a stored `"on"` renders pressed without playback and the first press then plays and stays on; an off press calls `pause()`; a `play()` rejection and an `error` event return the toggle to off, store `"off"` and announce "Sound is unavailable."; identical behaviour with `prefers-reduced-motion: reduce` matching and with the Motion toggle off; the property run over arbitrary stored states and motion settings checks that nothing is created or requested before the first press
    - `packages/web/src/audio-not-tracked.test.ts`: `git ls-files packages/web/public/audio` yields nothing, `.gitignore` contains the line `packages/web/public/audio/` and no `.kiro` entry
    - `packages/web/src/vite-config.test.ts`: the `define` value is `true` when a temporary base directory holds `public/audio/theme.mp3` and `false` when it does not; a Vite build of the Pages configuration without the file yields a bundle with the flag false and no `dist/audio/`
    - Extend `no-inner-html.test.ts` coverage to `sound.ts` (it is scanned automatically) and confirm `sound.ts` does not import `motion.ts`
    - **Validates: Requirements 19.1–19.19**

- [ ] 14. Optional extras
  - [x]* 14.1 Add sortable Manifest columns
    - `src/table/table.ts`: clicking a header sorts by that column using `sortRows`, with `aria-sort`; rows are never added, removed or altered, and the default order stays the Scene order
    - Add a unit test next to it that checks the row multiset is unchanged for every column
    - _Requirements: 5.9_

  - [x]* 14.2 Add the three star layers
    - `src/scene/stars.ts`: three deterministic star layers from a fixed seed behind the scene, with a 120 s CSS cycle that stops with the Motion toggle; test that the same seed gives the same positions
    - _Requirements: 7.15, 14.7_

  - [x]* 14.3 Add the scan-line animation
    - A 2.5 s scan line that plays once after a scan and is skipped while motion is off; test that it is absent under reduced motion
    - _Requirements: 14.6_

  - [x]* 14.4 Extend the layout property tests
    - File `packages/web/src/scene/layout.extended.property.test.ts`: 150 packages in a single band for each state, bands above and below the 60-object limit, every object of every band inside the 1280 px and 390 px viewports, and identical positions for permuted input order
    - _Requirements: 9.3, 9.4, 9.5, 9.7, 10.1, 10.2_

- [x] 15. Final checkpoint - Ensure all tests pass
  - Run `npm test` and `npm run build`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. The Property 1, 2, 3, 5, 7 and 8 tests and the static `innerHTML` check are not optional.
- The repository setting "Pages source: GitHub Actions" has to be switched on once by the maintainer; no task can do that.
- Task 1.2 changes `packages/core` (exports, `CoreDeps.successors`, `ScoredPackage.advisoryCount`). It is the only task outside `packages/web` apart from steering, `.gitignore`, `docs/third-party.md`, `LICENSES/` and the workflow.
- At 390 px the scene uses a narrow 390-unit-wide viewBox so the 13 px minimum text stays readable; the wide scene keeps the 1600 by 900 viewBox.
- The Theme_Track file (`packages/web/public/audio/theme.mp3`) is never committed; no task adds an audio file, and the Pages build has no Sound control.
- Each task references requirement clauses for traceability; property tests carry the property number from the design.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["1.5", "1.6", "1.7"] },
    { "id": 4, "tasks": ["1.8", "2.1", "3.1"] },
    { "id": 5, "tasks": ["2.2", "3.2", "3.3"] },
    { "id": 6, "tasks": ["3.4", "3.5"] },
    { "id": 7, "tasks": ["4"] },
    { "id": 8, "tasks": ["5.1", "6.1", "6.2"] },
    { "id": 9, "tasks": ["5.2", "5.3", "5.4", "6.3"] },
    { "id": 10, "tasks": ["5.5"] },
    { "id": 11, "tasks": ["6.4"] },
    { "id": 12, "tasks": ["6.5", "6.6"] },
    { "id": 13, "tasks": ["6.7"] },
    { "id": 14, "tasks": ["7"] },
    { "id": 15, "tasks": ["8.1"] },
    { "id": 16, "tasks": ["8.2"] },
    { "id": 17, "tasks": ["8.3", "8.4", "8.5"] },
    { "id": 18, "tasks": ["9.1"] },
    { "id": 19, "tasks": ["9.2"] },
    { "id": 20, "tasks": ["9.3", "9.4", "9.5"] },
    { "id": 21, "tasks": ["10.6"] },
    { "id": 22, "tasks": ["10.7"] },
    { "id": 23, "tasks": ["10.1"] },
    { "id": 24, "tasks": ["10.2"] },
    { "id": 25, "tasks": ["10.3", "10.4", "10.5"] },
    { "id": 26, "tasks": ["11"] },
    { "id": 27, "tasks": ["12.1"] },
    { "id": 28, "tasks": ["12.2"] },
    { "id": 29, "tasks": ["12.3"] },
    { "id": 30, "tasks": ["13.1", "13.2"] },
    { "id": 31, "tasks": ["13.3"] },
    { "id": 32, "tasks": ["14.1", "14.2", "14.4"] },
    { "id": 33, "tasks": ["14.3"] },
    { "id": 34, "tasks": ["15"] }
  ]
}
```
