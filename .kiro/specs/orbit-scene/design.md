# Design Document: orbit-scene

## Overview

The orbit-scene feature is the static web page of Necropolis: one Vite + TypeScript workspace package `packages/web`, plain DOM and SVG, no UI framework, CSS animations only. It loads the pure engine from spec `core-analysis` (`@necropolis/core`) in the browser and turns its `AuditResult` into the orbital necropolis: an SVG scene with three bands plus a "No signal" row, an equivalent table view ("Manifest"), a "Ship's log" evidence dialog, and a Markdown report export. The page runs in two modes — sample mode (bundled fixtures, works offline, shows the capture date) and live mode (user manifest, public registries, max 6 concurrent requests, 150-package limit, one registry failing never breaks the rest) — and is deployable to GitHub Pages as a fully static build with a relative base path.

An optional Sound toggle plays a looped theme track only when the owner places a file at the git-ignored path `packages/web/public/audio/theme.mp3` (Requirement 19). The Pages demo ships without it.

The visual contract is `.kiro/steering/design-system.md`: colours, typography, layout, placement, object shapes, motion, accessibility and copy are taken from that file verbatim. The wording rules of `product.md` (evidence, not verdicts) apply to every string on the page.

## Design Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | New npm workspace package `packages/web` (not `web/`) | The user's request fixes the location; one workspace keeps `core`, `mcp`, `gate`, `web` symmetrical. Requires a one-time steering alignment (see next section). |
| D2 | No UI framework; plain DOM + SVG + CSS | Mandated by `tech.md`. Vite bundles; state updates re-render SVG nodes imperatively. |
| D3 | Two modes, one code path | Sample mode and live mode both call the same `audit()`; only the injected `FetchFn`/clock differ. Sample mode uses the engine's fixture adapter plus a fixed reference clock (fixture `capturedAt`), so results are identical offline. |
| D4 | Scene data model is a pure projection of `AuditResult` | The scene module receives `AuditResult` and derives view models; no second state machine. Guarantees the table is a full equivalent of the scene (same packages, states, evidence). |
| D5 | Deterministic placement, no physics | Slots computed from object count with a name-checksum offset (design-system.md). No runtime collision solver; a grid-based layout with a property test guarantees no overlap. |
| D6 | Table "Manifest" renders from the same `AuditResult` | Sorting is optional and client-side only; the default order is weight-then-alphabetical, same as the scene, so both views show identical content. |
| D7 | Evidence panel is a native `<dialog>`-style region with focus trap | Keyboard operable, Esc closes, returns focus to the invoking object. |
| D8 | Motion off switch combines `prefers-reduced-motion` and a Motion toggle | design-system.md contract; CSS custom property `--motion` gates all animations; when off, final state is shown immediately. |
| D9 | Optional Sound toggle for one git-ignored theme file (Requirement 19) | The file `packages/web/public/audio/theme.mp3` is not committed because its licence is not settled. A build-time flag, computed in `vite.config.ts` from the file's existence, decides whether the toggle exists. No probe request, no audio element before the first press, off by default. The Pages demo ships without audio. See "Sound toggle". |
| D10 | Export = clipboard copy of the engine's `renderMarkdown` result | No share links, no JSON export (out of scope). |
| D11 | Vite `base: './'` and a GitHub Actions workflow | Project page under a sub-path; relative base keeps assets working. |
| **D12** | **A: the scene is SVG** | SVG (not canvas/WebGL): DOM accessibility (objects are buttons), CSS animations, declarative hit areas, `tech.md` forbids canvas/WebGL. **D12 = A.** |
| D13 | One link builder, `safeLink` in `src/dom.ts`, is the only code that creates an `<a>` from registry-derived data | Requirement 17. A single choke point gated by the core `safeRegistryUrl` makes link safety checkable by one unit test, one property test and one static check. |
| D14 | One set of text/attribute helpers in `src/dom.ts` is the only way registry text enters the DOM; `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` and `DOMParser` are banned in `packages/web/src` | Requirement 18. Removes the injection class instead of escaping it; enforced by a static test. |

## Steering Alignment: `packages/web` (must-do step)

`structure.md` and the `fileMatchPattern` of `design-system.md` still describe the web app as `web/`. Because the app now lives in `packages/web`, the steering files must be aligned as the **first task** of this spec, before any web code is written:

1. **`structure.md`**: replace the `web/` line with `packages/web/  index.html, src/, styles/, assets/ (fonts/, img/, ASSETS.md), public/ (audio/, git-ignored)` and update the import-rules sentence to name `packages/web` alongside `mcp` and `gate` as dependents of `core`.
2. **`.kiro/steering/design-system.md`**: change the front matter to `fileMatchPattern: "packages/web/**"` so the design system loads for all files under the new location. No content changes — the visual contract stays as written.
3. **`.gitignore` check**: ensure `packages/web/dist` (build output) and `packages/web/public/audio/` (the theme track, Requirement 19.17) are ignored while `.kiro/` is never ignored (repository rule).

Everything below assumes `packages/web` and treats design-system.md as the binding visual contract.

## Deviations from steering (explicit)

| Deviation | Reason |
|---|---|
| Table sorting is optional, not a must | User decision; the table is complete and equivalent without sorting. |

## Architecture

```mermaid
graph TD
    subgraph Browser [packages/web - static bundle]
        UI[app.ts - header, toggles, file input]
        PASTE[paste textarea]
        MODE[mode switch: sample / live]
        SCENE[scene.ts - SVG necropolis]
        TABLE[table.ts - Manifest view]
        LOG[shipslog.ts - evidence dialog]
        REPORT[report.ts - copy Markdown]
        STORE[cache.ts - sessionStorage + memory]
        DOM[dom.ts - el, text, svgEl, safeLink]
    end

    subgraph Core [@necropolis/core - from spec core-analysis]
        AUDIT[audit]
        MD[renderMarkdown]
        FIX[fixture adapter]
        SAFE[safeRegistryUrl]
    end

    SCENE --> DOM
    TABLE --> DOM
    LOG --> DOM
    UI --> DOM
    DOM -- every registry-derived href --> SAFE

    UI --> MODE
    MODE -- sample --> FIX
    MODE -- live --> STORE
    FIX --> AUDIT
    STORE --> AUDIT
    AUDIT --> SCENE
    AUDIT --> TABLE
    AUDIT --> LOG
    AUDIT --> MD --> REPORT
```

### Runtime flow

```mermaid
sequenceDiagram
    participant U as User
    participant W as packages/web
    participant C as @necropolis/core audit()
    participant R as Registries (PyPI/npm/OSV)

    U->>W: clicks "Try the ghost fleet sample" or picks file / pastes text
    W->>C: audit(manifestText, kind, deps)
    alt sample mode
        C-->>C: fixtureFetch + reference clock (capturedAt)
    else live mode
        C->>R: registry calls, max 6 concurrent, 24 h cache
        R-->>C: responses (some may fail per-package)
    end
    C-->>W: AuditResult (summary, packages, warnings)
    W->>W: render scene + table, announce summary, enable "Copy report"
    U->>W: focuses an object, Enter
    W->>W: open "Ship's log" dialog (focus trap, Esc closes)
```

### Package layout

```
packages/web/
├── package.json            # workspace member, deps: @necropolis/core, vite, vitest, fast-check
├── tsconfig.json           # strict, ES2022, DOM lib
├── vite.config.ts          # base: './', build to dist/, define __NECROPOLIS_AUDIO__ (Audio_Flag)
├── index.html
├── public/
│   └── audio/              # git-ignored; optional theme.mp3 (fonts and fixtures are imported, not copied)
└── src/
    ├── app.ts              # wiring: header, mode switch, scan, view toggle
    ├── modes.ts            # sample vs live CoreDeps construction
    ├── cache.ts            # Cache impl: memory + sessionStorage, 24 h TTL
    ├── clock.ts            # Clock impl (system clock; fixed clock for sample)
    ├── scene/
    │   ├── layout.ts       # band slots, deterministic placement, checksum offsets
    │   ├── shapes.ts       # alive/adrift/wreck/unknown/contamination SVG builders
    │   ├── stars.ts        # three deterministic star layers (optional extra)
    │   └── scene.ts        # builds the full SVG document
    ├── table/
    │   └── table.ts        # Manifest table, optional sorting
    ├── shipslog.ts         # evidence dialog
    ├── report.ts           # copy-to-clipboard of renderMarkdown(result)
    ├── dom.ts              # el/svgEl/text helpers + safeLink (only place anchors and registry text are built)
    ├── a11y.ts             # focus management, descriptions, announcements
    ├── motion.ts           # --motion gate, prefers-reduced-motion, Motion toggle
    ├── sound.ts            # Sound toggle, lazy Audio element (Requirement 19)
    ├── env.d.ts            # declare const __NECROPOLIS_AUDIO__: boolean
    (styles live in packages/web/styles/, not under src/)
```

`packages/web` imports only from `@necropolis/core` and its own modules; `core` never imports from it.

**Prerequisites in core** (one task, no behaviour change for existing hosts; found by reading the core sources):

1. `packages/core/src/index.ts` does not yet export what the web package needs. Add re-exports of `safeRegistryUrl`, `makeFixtureFetch`, `FixtureNotFoundError`, the `FixtureLoader` type, `successorsFromJson` and `loadSuccessors`.
2. The default fixture loader and the default `loadSuccessors()` resolve files with a runtime `import()` of a file URL four directories above the module. That works in Node but not in a Vite bundle. The web package therefore builds its own loader with `import.meta.glob` over `fixtures/**/*.json` (lazy, bundled at build time) and passes it to `makeFixtureFetch(loader)`. Sample mode does not set `fixtureMode`.

   *Correction (task 4.1).* This item named only the fixture loader and `loadSuccessors()` as unsafe, and treated the bundle as otherwise fine. `validate.ts` used the same runtime `import(new URL(…, import.meta.url).href)` for `audit-schema.json`; Vite rewrites that into a `data:` URL and browsers refuse to import it, so every sample audit failed in the built page. The rule is now: `core` has no runtime `import()` of a computed URL. JSON is read with a static `import … with { type: 'json' }` (schema, successors). `makeFixtureFetch` has no default loader; hosts inject one (`import.meta.glob` in the web package, `node:fs` in the gate) through `makeFixtureFetch(loader)` or `CoreDeps.fixtureLoader`. `build.test.ts` enforces it on the built output.
3. `audit()` calls `loadSuccessors()` with no argument, so a browser host cannot supply the successors. Add an optional `successors?: unknown` field to `CoreDeps` and call `loadSuccessors(deps.successors)`. The web package passes the parsed `data/successors.json`, imported by Vite.
4. `ScoredPackage` carries `contaminated` and `ringCount` but no advisory count, and the scene badge ("1 advisory", "3 advisories"), the Manifest column and the equivalence property all need the count. Add `advisoryCount: number` to `ScoredPackage` (and to `audit-schema.json`), set by the scorer from the advisory list it already has. `report/markdown.ts` may keep its fallback.

## Components and Interfaces

### Safe DOM helpers (dom.ts)

All DOM construction in `packages/web/src` goes through these helpers. They implement Requirement 17 (link safety) and Requirement 18 (no HTML injection).

```ts
import { safeRegistryUrl } from '@necropolis/core';

/** Create an HTML element; `text` becomes a text node (textContent), attrs go through setAttribute. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  text?: string,
): HTMLElementTagNameMap[K];

/** Same for SVG elements, via createElementNS('http://www.w3.org/2000/svg', tag). */
export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  text?: string,
): SVGElementTagNameMap[K];

/**
 * The only function in packages/web that creates an <a> from registry-derived data.
 * `url` is validated here with the core safeRegistryUrl; the anchor is built only from
 * the canonical href it returns. Anything else yields a plain text node.
 */
export function safeLink(label: string, url: string | undefined): HTMLAnchorElement | Text;
```

```pascal
ALGORITHM safeLink(label, url)
INPUT: label : string (registry-derived text); url : string OR undefined
OUTPUT: anchor element OR text node

PRECONDITION: none (url may be missing, hostile or malformed)
POSTCONDITION: result is an <a> IFF safeRegistryUrl(url) is defined;
               when an <a>: href = safeRegistryUrl(url), rel = "noopener noreferrer",
               textContent = label; otherwise a text node whose data = label;
               no HTML is ever parsed

BEGIN
  IF url = undefined THEN
    RETURN textNode(label)                       // 17.3
  END IF
  href ← safeRegistryUrl(url)                    // 17.1, 17.9: single gate
  IF href = undefined THEN
    RETURN textNode(label)                       // 17.4
  END IF
  a ← createElement("a")
  a.setAttribute("href", href)                   // canonical href, 17.7
  a.setAttribute("rel", "noopener noreferrer")   // 17.6
  a.textContent ← label
  RETURN a
END
```

Notes:
- `safeRegistryUrl` is idempotent on its own output (`href` of a parsed URL re-parses to itself), so validating again in the web layer is harmless when core has already validated the field. This is how Requirement 17.9 (an `AuditResult` field not validated by core) is covered without trusting upstream.
- Allowed schemes are `https:` and `http:` only (inherited from the core helper). `javascript:`, `data:`, `file:`, scheme-relative (`//host/x`), relative paths, and any string containing whitespace or control characters yield plain text.
- `el`, `svgEl` and text nodes use `createElement`, `createElementNS`, `textContent`, `createTextNode` and `setAttribute` only. Attribute names are always literals in our code; only attribute *values* may carry registry data.
- Event handlers are attached with `addEventListener`, never through attributes derived from registry data.

### Mode construction (modes.ts)

```ts
import type { CoreDeps } from '@necropolis/core';

export interface ModeDeps {
  live(): CoreDeps;    // real fetch, system clock, sessionStorage cache
  sample(): CoreDeps;   // fixture adapter, fixed clock at fixture capturedAt
}
```

Sample mode reads the bundled `fixtures/sample-requirements.txt` and `fixtures/sample-package.json` (imported as raw strings via Vite `?raw`), shows the fixture capture date in the UI, and never issues a network request. The only other request the page can make in this mode is the same-origin Theme_Track request after a Sound press (Requirement 2.3, 19.8).

### Scene layout (scene/layout.ts)

```ts
import type { AuditResult, ScoredPackage, State } from '@necropolis/core';

export interface BandModel {
  id: 'formation' | 'adrift' | 'graveyard' | 'nosignal';
  label: string;            // "In formation", "Adrift", "Wreck", "No signal"
  count: number;
  objects: SceneObject[];
}

export interface SceneObject {
  pkg: ScoredPackage;
  bandId: BandModel['id'];
  x: number;                // viewBox 1600x900 coordinates
  y: number;
  scale: 1 | 0.57;          // 56px default; 32px above 60 objects in a band
}

/** Weight order: contaminated first, then alphabetical by name. */
export function objectOrder(packages: ScoredPackage[]): ScoredPackage[];

/** Deterministic slot assignment; returns bands with placed objects. */
export function layout(result: AuditResult): BandModel[];
```

**Placement algorithm (preconditions, postconditions):**

```pascal
ALGORITHM placeBands(packages, viewBox)
INPUT: packages : list of ScoredPackage; viewBox 1600x900
OUTPUT: bands with x,y for every object

PRECONDITION: packages.length <= 150; viewBox fixed
POSTCONDITION: no two objects overlap; every object fully inside viewBox;
               placement is a pure function of (package names, states, counts)

BEGIN
  FOR each band b IN [formation, adrift, graveyard, nosignal] DO
    objects ← packages where bandOf(state) = b
    sort objects by (contaminated DESC, name ASC)
    cols ← ceiling(sqrt(objects * bandWidth / bandHeight))
    row-cap r ← floor(bandHeight / slotSize)
    n ← objects.length
    IF n > 60 THEN slotSize ← 32 ELSE slotSize ← 56
    FOR i FROM 0 TO n-1 DO
      col ← i MOD cols
      row ← i DIV cols
      x ← bandLeft + (col + 0.5) * bandWidth / cols
      y ← bandTop + (row + 0.5) * bandHeight / r
      jitter ← (checksum(name) MOD 7) - 3          // small deterministic offset
      objects[i].x ← x + jitter
      objects[i].y ← y
      ASSERT insideViewBox(objects[i]) AND
             noOverlap(objects[i], objects[0..i-1])  // slot pitch >= slotSize
    END FOR
  END FOR
END
```

Loop invariant: after placing object `i`, all objects `0..i` are inside the viewBox and pairwise non-overlapping (slot pitch ≥ slot size guarantees it; the ±3 px jitter is smaller than the safety margin). **Label fit.** Object slots are about 70 units apart but a 16-character label is about 125 units wide, so the grid alone does not keep labels apart. Mechanism: label width is estimated deterministically as `LABEL_CHAR_WIDTH` = 8 units per character (13-unit IBM Plex Mono advances 7.8). A band with 60 objects or fewer first tries `floor(region.width / FULL_LABEL_PITCH)` columns, where `FULL_LABEL_PITCH` = 17 chars × 8 + `LABEL_GAP` 8 = 144 (17 is the longest line, "silent since 2021"), and keeps them when the rows still fit the band; otherwise it keeps the dense grid. Each `SceneObject` then carries `labelChars = floor((colPitch − LABEL_GAP) / 8)` and `labelLines` (3 when the row pitch is at least 60, else 1). `shapes.labelPlan` truncates the name to `min(16, labelChars)` characters, and draws the release and advisory lines only when they fit whole and `labelLines` is 3; lines close up. The full name stays in the tooltip, `aria-label` and the table. Labels of compact (32 px) objects show only on focus or hover and are exempt. The wide viewBox keeps 30 units free below the last band for the labels of its last row; the narrow variant adds the same reserve to its height and has full-label columns, so its height grows with the rows. `shapes.visibleLabelBoxes` exposes the label rectangles used by the property test. At 390 px width the bands stack as three labelled grids (CSS re-layout, same coordinates are re-derived in a narrow viewBox variant).

**Extent, label block, row pitch and band sizing (correction, task 10.6).** The earlier text placed labels at a fixed offset and sized bands from default heights, so labels sat on hulls and rings, first rows were clipped and rows were cramped. The geometry is now:

- *Extent.* `objectExtent(pkg, scale)` is the full drawn box relative to the object centre: art (engine glow, hull, debris, buoy plate), hit area, the largest contamination ring (`RING_BASE_RADIUS` 30 plus `RING_STEP` 5 per extra ring, times scale, plus half a stroke) and the advisory badge.
- *Label block.* Name, release and advisory lines start at `labelTop` = the band's largest extent bottom + `LABEL_GAP_Y` (6) and are 15 units per line. Shapes read `SceneObject.labelTop`; no label offset is hard-coded.
- *Row pitch.* At least `up + down + LABEL_GAP_Y + lines × 15 + ROW_GAP` (8), where `up` and `down` are the band's largest extents. Compact (32 px) bands leave the label block out of the pitch (their labels show on focus) and reserve it as a tail under the last row. Column pitch is at least the widest extent plus jitter, so neighbouring rings never touch.
- *Band sizing.* A band is `BAND_PAD_TOP` (16) + rows × row pitch + `BAND_PAD_BOTTOM` (8), at least 110 (60 when empty). The scene starts `SCENE_PAD_TOP` (8) below the viewBox top. Rows are spread over the band height by sharing the spare height equally.
- *Wide viewBox height.* 900 (Requirement 7.1) when the content fits; spare height goes to the bands by weight (Wreck 4, others 1, empty bands 0.15 of that), so the graveyard orbit is the main band. When the content needs more than 900 (many objects), the viewBox grows in height only (width stays 1600) instead of shrinking pitches. Above 1500 the wide scene packs bands of more than two rows densely with name-only labels (`labelLines` 1). Narrow height is the sum of the band heights.
- *Label size follows the rendered scale (correction).* The wide ViewBox stays 1600 units wide, so a 1366 px screen renders it at 0.85 and 13-unit labels at 11 px. `labelScaleFor(containerWidth, variant)` returns `k = max(1, 1600 / width)` rounded up to 0.05 and capped at 1.25 (1280 px); `layout(result, variant, k)` and `buildScene(..., k)` draw labels at `13 * k` units and scale every label metric (character width `8 * k`, line step `15 * k`, label gap, full-label pitch, badge radius) by `k`, so the rendered label is at least 13 CSS px from 1280 px up (Requirement 7.14) and the no-overlap properties keep holding. `app.ts` reads the container width and re-renders from the same result when a resize changes `k`. Below 1280 px the wide scene is unchanged in this respect and its labels render smaller.
- *Planet arc clearance (correction).* The arc is `planetArcPath` (rise 140, peak 70 above the bottom edge). The space below the last band is `SCENE_PAD_BOTTOM` = peak + 8, so no band frame or label, empty bands included, touches the arc.
- *Page fit.* `svg.scene` is `max-width: 100%`, border-box; `html` clips horizontal overflow and the containers have `min-width: 0`. The input block (sample link, paste label above a 4-row text area) is one `.input-panel` between the summary and the scene.

### Object shapes (scene/shapes.ts)

```ts
export function buildShip(pkg: ScoredPackage, obj: SceneObject): SVGGElement;
```

Per design-system.md, one builder per state plus an overlay builder:

- `alive` — whole ship, two `--running` lights, `--engine` glow.
- `adrift` — same hull in `--drift`, rotated 20–35° (deterministic per name checksum), no lights, label "silent since 2021".
- `wreck` — hull broken in two, three debris pieces, buoy plate with `--spectre` glow, label "last release 2015". Presumed (age > 48 mo, no signal): dashed outline, label "presumed lost".
- `unknown` — probe outline with "?", label "no signal".
- Contamination overlay — `--hazard` rings per `ringCount` (1/2/3) plus a badge with the advisory count, label "N advisories" ("1 advisory" for a count of 1, chosen by the `advisoryCountPhrase` helper in `wording.ts`), overlaid on any state.

Each object group is a `<g role="button" tabindex="0">` built with `svgEl`. Registry-derived strings (name, labels) are set with `textContent` or `setAttribute` only. The tooltip is an SVG `<title>` child set with `textContent`; it contains text only and no links. The scene contains no anchors at all: links appear only in the Ship's log and the Manifest table. Each group has an accessible description, e.g. `"nose, wreck, last release 2 June 2015, no advisories"`. State never depends on colour alone: every state has its own shape and a text label. Names longer than 16 characters are truncated with an ellipsis in the scene; the full name appears in the accessible description, tooltip and table.

### Table view (table/table.ts)

```ts
export interface ManifestRow {
  name: string;
  ecosystem: 'pypi' | 'npm';
  pinnedVersion: string;   // '—' when range only
  state: State;            // with label: alive / adrift / wreck / unknown
  lastRelease: string;     // date or 'no signal'
  signals: string;         // deprecated / yanked / Inactive / presumed lost / —
  advisories: number;
  successor?: { name: string; source_url: string };
}

export function renderTable(result: AuditResult): HTMLTableElement;
export function sortRows(rows: ManifestRow[], key: keyof ManifestRow): ManifestRow[]; // optional
```

Columns: Package, Ecosystem, Pinned version, State, Last release, Signals, Advisories, Successor (design-system.md). Same `AuditResult` as the scene — same packages, states, evidence. Cells are built with `el(...)` and text nodes. The package name is a button that opens the Ship's log. The Successor cell shows the successor name as text; if a successor source URL is shown at all, it goes through `safeLink`. A "Skip to table view" link (a static in-page anchor, not registry-derived) is the first focusable element on the page. The chosen view (Scene/Table) is remembered in `localStorage`.

### Ship's log (shipslog.ts)

```ts
export function openShipsLog(pkg: ScoredPackage, anchor: HTMLElement): void;
```

A dialog sliding in from the right (from the bottom on phones), never covering the selected object. Contents per package: every evidence item (fact text, a source link, observed-at time), the epitaph, and the successor with its source link when present. Every link (evidence source URLs, repository URLs, successor source URLs) is created with `safeLink(label, url)`; a rejected or missing URL renders its label as plain text, so the evidence fact stays visible without a clickable link. All text is set via `textContent`. Focus trap; Esc closes and returns focus to the invoking object.

### Report export (report.ts)

```ts
export async function copyReport(result: AuditResult): Promise<'copied' | 'failed'>;
```

Renders `renderMarkdown(result)` (from core) and writes it to the clipboard via `navigator.clipboard.writeText`, with a fallback to a select-and-copy flow. Button shows "Copy report" and confirms with a non-modal status message.

### Cache (cache.ts)

```ts
export function makeSessionCache(): Cache; // memory Map + sessionStorage, 24 h TTL
```

Implements the core `Cache` interface for live mode: in-memory first, `sessionStorage` mirror, both keyed by URL, both with 24-hour TTL checked against the injected clock.

### Motion and accessibility (motion.ts, a11y.ts)

- `--motion` CSS custom property; Motion toggle sets it and persists in `localStorage`.
- `prefers-reduced-motion: reduce` forces it off regardless of the toggle.
- When motion is off, all CSS animations are stopped and final states shown immediately; nothing blinks faster than once per second (all durations from design-system.md are ≥ 2.4 s).
- Objects are buttons in tab order, band by band; arrow keys move focus within and between bands; 3 px `--running` focus ring.
- After a scan, a text summary is announced via `aria-live`: "15 packages: 9 in formation, 3 adrift, 3 wrecks, 2 contaminated".
- Text contrast ≥ 4.5:1 (palette in design-system.md is chosen for this; a contrast unit test asserts the token pairs used for text).

### Explainer (explainer.ts, Requirement 20)

- `buildExplainer(doc)` returns `{ element, headerLink, open }`. `element` is `<details id="how-it-works" class="explainer">` with a `<summary>` "How it works", mounted in `app.ts` below the input panel (always present, closed by default). `headerLink` is `<a href="#how-it-works">How it works</a>`, inserted into the header controls before the Motion slot; it is one short inline link, so the wrapping header still fits at 1280 px and 390 px.
- `open()` sets `details.open = true`, focuses the `<summary>` and scrolls it into view when `scrollIntoView` exists. The header link click and the initial/`hashchange` fragment `#how-it-works` both call it.
- All copy lives in `explainer.ts` as plain data (`EXPLAINER_COPY`) built through `el`, `text` and `safeLink`, so a vocabulary scan can read it from one place. The month figures are interpolated from `config.ADRIFT_MONTHS` and `config.WRECK_MONTHS`; no numeric literal for them appears in the file. The one sentence that mentions the word "dead" (as the rule that it needs an explicit signal) is exported as `EXPLAINER_DEAD_SENTENCE` so the vocabulary check (task 10.4) can allow exactly that sentence.
- Source links use `safeLink` with the three registry home pages; no other `<a>` is created.
- Styling in `styles/explainer.css` with tokens only (`--panel`, `--line`, `--text`, `--muted`, `--running` focus ring); IBM Plex Mono is not needed, headings use Cinzel through the existing heading rule.
- Tests (`explainer.test.ts`): section present before any scan; links equal `safeRegistryUrl` output with `rel="noopener noreferrer"`; thresholds in text equal `config`; no "deps-gate"/"hook"; "dead" occurs only in `EXPLAINER_DEAD_SENTENCE` and never next to "wreck ="; header link opens the section and focuses the summary; the file is scanned by the existing static no-inner-html test automatically.

### Sound toggle (sound.ts, Requirement 19)

An optional, off-by-default header button that plays one looped file. The file is not in the repository.

**Audio_Flag (build time).** `vite.config.ts` computes `existsSync(resolve(__dirname, 'public/audio/theme.mp3'))` and injects it with `define: { __NECROPOLIS_AUDIO__: JSON.stringify(exists) }`. `src/env.d.ts` declares `declare const __NECROPOLIS_AUDIO__: boolean`. This constant is the only way the app learns whether the file exists: no `fetch`, no HEAD request, no `Audio` probe, no `import.meta.glob` (Vite cannot import from `public/`) (19.12). `app.ts` reads the constant once and passes it to `mountSoundToggle`, so tests can pass either value without touching the build.

```ts
export interface SoundDeps {
  audioAvailable: boolean;                 // __NECROPOLIS_AUDIO__ in production
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  createAudio(url: string): HTMLAudioElement;   // default: (u) => new Audio(u)
  baseURI: string;                         // document.baseURI
  announce(message: string): void;         // non-modal status region
}
export function mountSoundToggle(header: HTMLElement, deps: SoundDeps): HTMLButtonElement | undefined;
```

**Flag false: the control is hidden, not disabled.** `mountSoundToggle` returns `undefined` and adds nothing to the DOM. A disabled button would need an explanation of a missing file that visitors cannot act on. In this state the module creates no audio element, makes no request for the track, and writes no console message (19.11). The header at 1280 px and 390 px (Requirement 10.5) then contains no Sound control.

**Flag true: the control.**

- A `<button type="button">` with visible text "Sound", so the accessible name is "Sound" (19.3). The state is `aria-pressed="true|false"`. Enter and Space work because it is a native button (19.4). The 3 px `--running` focus ring comes from the shared focus style.
- State key: `localStorage['necropolis.sound']`, value `"on"` or `"off"`. Absent means off (19.2). Writes happen on every change (19.5). Reads and writes are wrapped in try/catch; if storage throws, the toggle works for the session only.
- On load, a stored `"on"` renders `aria-pressed="true"` but starts nothing and creates no audio element (19.6, 19.7, 19.14). The toggle is then "armed": the first press in the session starts playback and the state stays `"on"`. Any later press toggles normally. A stored `"off"` or no value renders `aria-pressed="false"`.
- On a press that turns sound on (or the first press while armed): create the element once with `deps.createAudio(new URL('audio/theme.mp3', deps.baseURI).href)`, set `loop = true` and `volume = 0.4`, and call `play()` (19.8). The element is created in this press handler only. Nothing is created or requested earlier.
- On a press that turns sound off: `pause()` and keep the element for reuse (19.9).
- Failure (19.10): `play()` returning a rejected promise, or an `error` event on the element, sets the toggle to `aria-pressed="false"`, stores `"off"`, and calls `announce("Sound is unavailable.")`. The message goes to the non-modal status region. There is no dialog and no thrown error.
- Motion independence (19.13): `sound.ts` does not import `motion.ts` and does not read `prefers-reduced-motion` or the Motion toggle. The toggle triggers no animation or flashing (19.15).
- Offline (19.16): the track is a same-origin file in `dist/audio/`, so playback after a press needs no network when the build contains it.

```pascal
PROCEDURE onPress()
  IF audio = null THEN                      // first press this session
    IF state = "off" THEN state ← "on" END IF   // armed "on" stays "on"
    audio ← createAudio(url(baseURI, "audio/theme.mp3"))
    audio.loop ← true; audio.volume ← 0.4
    store("on"); setPressed(true)
    play(audio) ON REJECT OR audio.error → fail()
  ELSE IF state = "on" THEN
    audio.pause(); state ← "off"; store("off"); setPressed(false)
  ELSE
    state ← "on"; store("on"); setPressed(true)
    play(audio) ON REJECT → fail()
  END IF
END PROCEDURE

PROCEDURE fail()
  state ← "off"; store("off"); setPressed(false); announce("Sound is unavailable.")
END PROCEDURE
```

**Repository and deployment.**

- `.gitignore` lists `packages/web/public/audio/` (19.17). Git tracks no file under it.
- `packages/web/assets/ASSETS.md` (and the root `README.md` if the owner prefers) carries a short note: the track path is `packages/web/public/audio/theme.mp3`; the file is not committed; the Pages demo ships without it; the owner supplies a file whose licence permits distribution before it is deployed (19.18). An asset entry for the file is added only when such a file is added.
- The Pages workflow runs without the file, so the deployed build has `__NECROPOLIS_AUDIO__ = false` and no Sound control (19.19). A locally built page with the file present has the control.

## Data Models

The web layer adds only view models (`BandModel`, `SceneObject`, `ManifestRow` above). Everything else is `AuditResult`, `ScoredPackage`, `EvidenceItem`, `Successor` from `@necropolis/core` — the core-analysis design's types, unchanged.

### Wording rules applied at render time

Every user-visible string derived from a state:

| Condition | Wording |
|---|---|
| explicit registry signal (deprecated, yanked, Inactive) | the signal text; "dead" allowed |
| age > 24 months | "silent since \<year\>" |
| age > 48 months, no signal | "presumed lost" |
| registry silent / 404 | "no signal" |

Age alone never produces "dead".

## Error Handling

| Failure | Boundary | Outcome |
|---|---|---|
| Live registry request fails for one package | `@necropolis/core` clients | `state = 'unknown'`, object in "No signal" row; other packages unaffected (core-analysis Req 7.1) |
| All registries unreachable (offline live scan) | per-package failures bubble as unknown states | Page stays usable; summary counts `unknown`; a notice suggests sample mode |
| Pasted manifest is garbage | core parsers | Zero entries + warnings; page shows the warnings and an empty scene with "No signal" count 0 |
| Manifest > 150 packages | `audit()` | First 150 processed; warning shown in a warnings region under the header |
| Clipboard write denied | `report.ts` fallback | Textarea + `document.execCommand('copy')`; if still denied, show the Markdown in the dialog for manual copy (set via `textContent` of a `<pre>`/`<textarea>`, never as HTML) |
| `sessionStorage` unavailable (private mode quirks) | `cache.ts` | Memory-only cache; a console info, no user-facing failure |
| Registry-derived URL missing, or rejected by `safeRegistryUrl` (`javascript:`, `data:`, `file:`, `//host`, relative, whitespace/control chars, unparseable) | `safeLink` in `dom.ts` | Label rendered as plain text, no anchor, no console error and no warning banner; the evidence fact remains readable. Applies to evidence source URLs, repository URLs and successor source URLs |
| `AuditResult` URL field not validated upstream | `safeLink` | Validated again with the core helper before use; same outcome as a rejected URL |
| Registry or manifest text contains markup (`<img onerror=...>`, `<script>`, quotes, `&`) | `dom.ts` helpers | Shown literally as text; no element or attribute is added |
| Vite asset 404 on Pages sub-path | `base: './'` | Relative URLs; verified in the deploy smoke check |

## Testing Strategy

**Framework**: Vitest + fast-check; jsdom for DOM tests. Tests never hit the network: sample-mode tests use the engine's fixture adapter, live-mode tests inject a stub `FetchFn` returning fixture `Response` objects; any real network attempt fails with an error naming the URL.

### Property-based tests (fast-check, ≥ 100 runs)

| Property | Generator sketch | Verifies |
|---|---|---|
| No-overlap placement | Arbitrary `AuditResult` (0–150 packages, random states/contaminated flags); run `layout()` | Every pair of objects in a band is non-overlapping; every object inside the viewBox; layout is a pure function (same input → same output) |
| View equivalence | Arbitrary `AuditResult`; render scene and table from the same result | The set of package names/states in the table equals the set in the scene bands (including `unknown`), counts match the summary |
| Wording rules | Arbitrary states, ages, signal combinations | "dead" appears iff an explicit registry signal is present; age-only cases yield "silent since"/"presumed lost" |
| Shape/label consistency | Arbitrary `ScoredPackage` | Object shape and label match the state table; ringCount = 1/2/3 for 1–2/3–5/6+ advisories |
| Link safety | Hostile URL strings (see Property 7) rendered through every link site | Every anchor has an accepted canonical href and `rel="noopener noreferrer"`; rejected inputs become plain text |
| Text-only registry data | Hostile strings containing `<`, `>`, `&`, quotes and tag payloads (see Property 8) injected in every registry-derived field | Shown literally; DOM element count unchanged |

### Unit / DOM tests

- `modes.test.ts`: sample deps never call the real fetch; live deps wrap the session cache.
- `cache.test.ts`: 24 h TTL honoured; `sessionStorage` mirror read/write.
- `table.test.ts`: columns per design-system.md; optional sort keeps rows intact.
- `shipslog.test.ts`: dialog opens with focus inside; Esc returns focus to the anchor; evidence links present.
- `report.test.ts`: copies `renderMarkdown` output verbatim.
- `a11y.test.ts`: tab order band by band; accessible description format; summary announced (`aria-live`); contrast of text token pairs ≥ 4.5:1 (computed from the palette values).
- `dom.test.ts`: `safeLink` examples (`https://example.org/a` → anchor; `undefined`, `javascript:alert(1)`, `data:text/html,x`, `file:///etc/passwd`, `//evil.example/x`, `/relative`, `https://a.b/c d` → plain text); `el`/`svgEl` set text via `textContent`.
- `no-inner-html.test.ts` (static check): reads every `*.ts` file under `packages/web/src` (excluding `*.test.ts`) and fails on any match of `/\b(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write|new DOMParser/`.
- `motion.test.ts`: `--motion` off stops all animation classes; `prefers-reduced-motion` overrides the toggle.
- `sound.test.ts` (Requirement 19, stub `createAudio`, stub storage, stub `fetch` that fails the test if called):
  - flag false: `mountSoundToggle` returns `undefined`, the header has no Sound control, `createAudio` is never called, no console output;
  - flag true: the toggle exists with accessible name "Sound" and `aria-pressed="false"` when storage is empty;
  - nothing loads before the press: after mount (including with stored `"on"`), `createAudio` was not called and `fetch` was not called;
  - first press: `createAudio` called once with a URL ending `audio/theme.mp3` relative to `baseURI`, `loop === true`, `volume === 0.4`, `play()` called;
  - state persisted: each change writes `necropolis.sound` as `"on"` or `"off"`; a stored `"on"` renders `aria-pressed="true"` without playback, and the first press then plays and stays `"on"`;
  - off press calls `pause()`;
  - `play()` rejection and an `error` event return the toggle to off, store `"off"` and announce "Sound is unavailable.";
  - reduced motion: with `prefers-reduced-motion: reduce` matching, and with the Motion toggle off, the press still plays; the module does not import `motion.ts`;
  - no probe: no HEAD request or any request is issued by mount.
- `audio-not-tracked.test.ts` (static): `git ls-files packages/web/public/audio` yields nothing, and `.gitignore` contains the line `packages/web/public/audio/` and no `.kiro` entry.
- `vite-config.test.ts`: the `define` value is `true` when the file exists and `false` when it does not (the config function takes the base directory as a parameter so a temp directory can be used).

### Build / deploy check

- `vite build` produces `dist/` with relative asset paths; the GitHub Actions workflow builds and deploys to the project page; a smoke assertion loads `dist/index.html` in jsdom, runs the sample scan, and expects the summary announcement. The Pages workflow builds without `public/audio/theme.mp3`; a check asserts the built bundle has the Audio_Flag false and `dist/audio/` absent (Requirement 19.19).

## Performance Considerations

- ≤ 150 objects as static SVG groups — no animation cost concerns (CSS transforms only; stars layer uses one animated group, not per-star animation).
- Live mode bounded by the core's 6-request limiter and 24 h cache; a repeat scan of the same manifest in one session re-uses the cache.
- SVG built once per scan; view toggle (Scene/Table) toggles visibility rather than re-rendering.
- Scan-line animation (2.5 s, once) is an optional extra and disabled when motion is off.

## Security Considerations

- No backend, no accounts, no secrets; the Pages deploy is static files only.
- All registry calls go to the CORS-enabled public APIs listed in `tech.md`; GitHub API is out of scope in the browser.
- Manifest text and registry strings are inserted into DOM/SVG via `textContent`, text nodes and `setAttribute` values only (helpers in `dom.ts`). `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` and `DOMParser` are not used in `packages/web/src`, and a static test enforces it (Requirement 18). Pasted content, package names, versions, deprecation messages, summaries, advisory text and epitaph parts cannot inject markup. This covers the scene, Manifest table, Ship's log, warnings region, summary, tooltips, accessible descriptions and the Markdown fallback dialog.
- Links from registry data (evidence source URLs, repository URLs, successor source URLs) are built only by `safeLink`, which gates on the core `safeRegistryUrl`: clean `https:`/`http:` URLs only, canonical `href`, always `rel="noopener noreferrer"`. Everything else becomes plain text. No link is ever built from a raw registry string, and `javascript:`, `data:`, `file:` and scheme-relative URLs never reach an `href` (Requirement 17).
- Attribute names and event handlers are never derived from registry data; only attribute values are.
- `sessionStorage` cache stores only registry response bodies keyed by URL.
- The Theme_Track is a same-origin static file. The page requests no third-party audio and never probes for the file. The file is git-ignored so no file of unsettled licence enters the repository or the Pages deployment.

## Dependencies

| Dependency | License | Use |
|---|---|---|
| `@necropolis/core` (workspace) | AGPL-3.0-only | audit, types, renderMarkdown, fixture adapter, `safeRegistryUrl` (needs re-export from the core entry point) |
| `vite` | MIT | build, dev server |
| `vitest`, `fast-check` | MIT | tests (dev) |
| `jsdom` | MIT | DOM tests (dev) |

All MIT — within the allowed set; recorded in `docs/third-party.md`. No runtime dependencies beyond the core. New source files carry `// SPDX-License-Identifier: AGPL-3.0-only`.

## Correctness Properties

### Property 1: Placement never overlaps and never leaves the viewBox

*For all* `AuditResult` inputs with ≤ 150 packages (names up to 40 characters, every state, contaminated or not), `layout()` produces objects such that no two objects in the same band overlap and every object lies fully inside the 1600×900 viewBox; no two labels visible at rest (`visibleLabelBoxes`, width = characters × `LABEL_CHAR_WIDTH`) overlap and each lies inside the viewBox; the output is a pure function of the input. The 30-package sample is checked for the same label rule in `scene/labels.test.ts`.

**Validates: Requirements 9.3, 9.4, 9.5**

### Property 2: Scene/table equivalence

*For all* `AuditResult` inputs, the set of (name, state, contaminated, advisory count) tuples rendered in the Manifest table equals the set rendered in the scene bands, and both equal the tuples derived from `result.packages`; band counters and the text summary equal `result.summary`.

**Validates: Requirements 5.7, 5.8**

### Property 3: Wording — evidence, not verdicts

*For all* rendered strings and *for all* packages without an explicit registry signal, the word "dead" does not appear; packages aged > 24 months render "silent since \<year\>" or, beyond 48 months, "presumed lost".

**Validates: Requirements 15.2, 15.3, 15.5, 15.6**

### Property 4: Ring count mapping

*For all* packages, the number of contamination rings rendered is 1, 2, or 3 exactly when the advisory count is 1–2, 3–5, or ≥ 6; 0 advisories render no rings.

**Validates: Requirements 7.8, 7.9**

### Property 5: Sample mode is offline-safe

*For all* user interactions in sample mode, no network request is issued other than the same-origin Theme_Track request after a Sound press; any attempted fetch of a non-fixture URL fails with an error naming the URL.

**Validates: Requirements 2.3, 2.7**

### Property 6: Keyboard completeness

*For all* objects in the scene, the object is reachable by Tab, operable by Enter/Space, opens the Ship's log, and Esc returns focus to the object.

**Validates: Requirements 11.1, 11.7, 13.1, 13.6**

### Property 7: Link safety

*For all* URL strings, including hostile ones, every anchor that the Web_App renders from registry data (evidence source URLs, repository URLs, successor source URLs) has an `href` equal to `safeRegistryUrl(input)` (a canonical `https:` or `http:` URL) and `rel="noopener noreferrer"`. When `safeRegistryUrl(input)` is `undefined`, or the URL is missing, no anchor is rendered and the label appears as plain text.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9**

Test sketch (`dom.test.ts`, fast-check, ≥ 100 runs):

```ts
const hostileUrl = fc.oneof(
  fc.webUrl(),                                                  // clean http(s)
  fc.constantFrom('javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>',
                  'file:///etc/passwd', '//evil.example/x', '/relative/path', 'ftp://h/x',
                  'https://a.example/b c', 'https://a.example/\u0000', ' https://a.example'),
  fc.string(),                                                  // arbitrary junk
  fc.constant(undefined),
);

fc.assert(fc.property(hostileUrl, fc.string(), (url, label) => {
  const node = safeLink(label, url);
  const accepted = url === undefined ? undefined : safeRegistryUrl(url);
  if (accepted === undefined) {
    expect(node).toBeInstanceOf(Text);                          // plain text, no anchor
    expect((node as Text).data).toBe(label);
  } else {
    const a = node as HTMLAnchorElement;
    expect(a.tagName).toBe('A');
    expect(a.getAttribute('href')).toBe(accepted);
    expect(['https:', 'http:']).toContain(new URL(accepted).protocol);
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.textContent).toBe(label);
  }
}));

// Site-level check: render the Ship's log and Manifest table for an AuditResult whose
// evidence/successor/repository URLs come from hostileUrl, then assert
// every `a[href]` in the document satisfies the accepted-href + rel condition above.
```

### Property 8: Registry text is inert

*For all* package names, versions, deprecation messages, summaries, advisory text, epitaph parts and warnings, including strings made of `<`, `>`, `&`, `"`, `'` and tag payloads such as `<img src=x onerror=alert(1)>`, the rendered Scene, Manifest table, Ship's log, warnings region, summary, tooltips, accessible descriptions and Markdown fallback dialog show those characters literally as text and add no element and no attribute to the DOM beyond those the renderer itself creates. Statically, no source file under `packages/web/src` uses `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` or `DOMParser`.

**Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6**

Test sketch (`dom.test.ts`, `no-inner-html.test.ts`):

```ts
const hostileText = fc.oneof(
  fc.constantFrom('<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '"><svg onload=x>',
                  "'&amp;<>\"'"),
  fc.stringOf(fc.constantFrom('<', '>', '&', '"', "'", 'a', ' ')),
);

fc.assert(fc.property(auditResultWith(hostileText), (result) => {
  const baseline = renderAll(auditResultWith(fc.constant('x')) /* same shape, benign text */);
  const root = renderAll(result);
  // 1. no injected elements: same element-tag multiset as the benign render of the same shape
  expect(tagCounts(root)).toEqual(tagCounts(baseline));
  // 2. no injected attributes: no on* attribute anywhere, and no attribute value outside
  //    the set the renderer itself writes for that element
  expect(root.querySelectorAll('[onerror],[onload],[onclick]').length).toBe(0);
  // 3. the hostile string appears literally in the text content
  expect(root.textContent).toContain(result.packages[0].name.slice(0, 16));
}));

// Static check (no-inner-html.test.ts)
const banned = /\b(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write|new\s+DOMParser/;
for (const file of listSourceFiles('packages/web/src', { excludeTests: true })) {
  expect(readFileSync(file, 'utf8')).not.toMatch(banned);
}
```

Names longer than the slot label width (at most 16 characters) are truncated in the scene with an ellipsis (Requirement 7.11); the equality in step 3 therefore compares the visible prefix, while the Manifest table and tooltip are checked against the full string.

### Property 9: Sound is user-initiated and independent of motion

*For all* page loads and stored states, no audio element is created and no request for the Theme_Track is issued until the user presses the Sound toggle; when the Audio_Flag is false the toggle is absent and nothing about audio happens at all. *For all* values of `prefers-reduced-motion` and of the Motion toggle, a press behaves identically. The first playback uses `loop = true` and `volume = 0.4`.

**Validates: Requirements 19.1, 19.6, 19.7, 19.8, 19.11, 19.12, 19.13, 19.14**

## Example Usage

```ts
// app.ts — wiring a scan (illustrative)
import { audit, renderMarkdown } from '@necropolis/core';
import { liveDeps, sampleDeps } from './modes';
import { layout } from './scene/layout';
import { renderTable } from './table/table';
import { openShipsLog } from './shipslog';
import { copyReport } from './report';

async function scan(manifestText: string, kind: 'requirements.txt' | 'package.json', mode: 'sample' | 'live') {
  const deps = mode === 'sample' ? sampleDeps() : liveDeps();
  const result = await audit(manifestText, kind, deps);
  renderScene(layout(result), openShipsLog);   // SVG
  renderTable(result);                         // Manifest
  announceSummary(result);                     // aria-live
  copyReportButton.onclick = () => copyReport(result); // uses renderMarkdown internally
}
```

```ts
// Sample mode deps — fixture adapter + reference clock at capture date
import { makeFixtureFetch } from '@necropolis/core';
import sampleManifest from '../../fixtures/sample-package.json?raw';

export function sampleDeps(): CoreDeps {
  return {
    fetch: makeFixtureFetch(viteGlobLoader), // bundled fixtures, never touches the network
    successors: successorsJson,              // parsed data/successors.json
    clock: { now: () => fixtureCapturedAtMs }, // stable, from fixture envelope
    cache: noOpCache(),
  };
}
```
