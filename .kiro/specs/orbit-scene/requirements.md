# Requirements Document

Accepted by the owner on 2 December 2026 with rulings 1–5

## Introduction

The `orbit-scene` feature is the static web page of Necropolis. It lives in the npm workspace package `packages/web` (Vite, TypeScript, plain DOM and SVG, CSS animations only) and uses the pure engine `@necropolis/core` from the `core-analysis` spec to turn an audit result into an orbital necropolis: an SVG scene with three bands and a "No signal" row, an equivalent table view ("Manifest"), a "Ship's log" evidence dialog, and a Markdown report export.

The page runs in two modes. Sample mode uses bundled fixtures, works offline, and shows the fixture capture date. Live mode audits a user-supplied manifest (file or pasted text) against the public registries. The page deploys as a static site to GitHub Pages.

The visual contract is `.kiro/steering/design-system.md`. The wording rule of `.kiro/steering/product.md` (evidence, not verdicts) applies to every string on the page.

An optional Sound toggle plays a looped theme track when an audio file is present at one documented, git-ignored path (Requirement 19). The audio file is not part of the repository and the deployed demo ships without it unless the owner later provides a distributable file.

Out of scope: share links, JSON export, any backend or account, and any AI model. Table sorting, the star layers and the scan-line animation are optional.

## Glossary

- **Web_App**: The page built from the `packages/web` package.
- **Core**: The `@necropolis/core` engine from the `core-analysis` spec. It exports `audit`, `renderMarkdown`, the fixture adapter, and the types `AuditResult`, `ScoredPackage`, `EvidenceItem` and `Successor`.
- **Audit_Result**: The object returned by the Core `audit` function: `summary`, `packages`, `warnings`.
- **Scored_Package**: One element of `Audit_Result.packages`, with state, contaminated flag, ring count, evidence items, epitaph and optional successor.
- **Manifest_Input**: Text of a `requirements.txt` or `package.json` file, supplied by file selection or by pasting into the text area.
- **Sample_Mode**: Operating mode that audits the bundled sample manifests using recorded fixtures, with no network request.
- **Live_Mode**: Operating mode that audits a Manifest_Input against the public PyPI, npm and OSV.dev endpoints.
- **Capture_Date**: The date recorded in the bundled fixtures' metadata.
- **Scene**: The SVG rendering of an Audit_Result as bands of objects.
- **Band**: A labelled region of the Scene. The four bands are "In formation" (state `alive`), "Adrift" (state `adrift`), "Wreck" (state `wreck`, the graveyard orbit) and "No signal" (state `unknown`).
- **Scene_Object**: The SVG group that represents one Scored_Package in the Scene.
- **Contamination_Rings**: The `--hazard` rings and count badge overlaid on a Scene_Object when the package is contaminated.
- **Layout_Engine**: The module `scene/layout.ts` that assigns a position to every Scene_Object.
- **ViewBox**: The SVG coordinate space of 1600 by 900 units.
- **Manifest_View**: The table view titled "Manifest" with the columns Package, Ecosystem, Pinned version, State, Last release, Signals, Advisories and Successor.
- **View_Toggle**: The control that switches between the Scene and the Manifest_View.
- **Ships_Log**: The dialog that shows the evidence, epitaph and successor of one Scored_Package.
- **Report_Exporter**: The module `report.ts` that copies the Core Markdown report to the clipboard.
- **Session_Cache**: The Cache implementation for Live_Mode that keeps responses in memory and in `sessionStorage` for 24 hours.
- **Motion_Control**: The Motion toggle together with the `prefers-reduced-motion` media query; it gates all CSS animation.
- **Safe_URL_Helper**: The Core function `safeRegistryUrl` in `packages/core/src/sources/safe-url.ts`, specified in `core-analysis` Requirement 10. It returns the canonical `href` for a clean `https:` or `http:` URL and `undefined` otherwise.
- **Registry_Data**: Any string that originates from a registry, from OSV.dev, from `data/successors.json` or from a Manifest_Input, including package names, versions, deprecation messages, summaries, advisory text, URLs and epitaph parts.
- **Registry_Link**: An HTML anchor whose `href` is derived from Registry_Data (an evidence source URL, a repository URL or a successor source URL).
- **Explicit_Signal**: An npm `deprecated` message, a PyPI `yanked` flag, a PyPI classifier `Development Status :: 7 - Inactive`, or an archived repository flag.
- **Steering_Files**: `.kiro/steering/structure.md` and `.kiro/steering/design-system.md`.
- **Sound_Toggle**: The header button that starts and stops the Theme_Track and exposes its state through `aria-pressed`.
- **Theme_Track**: The looped audio file at `packages/web/public/audio/theme.mp3`, served as `dist/audio/theme.mp3` and fetched at runtime as `audio/theme.mp3` relative to the page base. The file is not committed.
- **Audio_Flag**: A build-time constant computed in `vite.config.ts` from the existence of the Theme_Track file and injected with the Vite `define` option. It is the only means by which the Web_App detects the Theme_Track. (`import.meta.glob` is not used because Vite cannot import files from `public/`.)
- **Pages_Workflow**: The GitHub Actions workflow that builds and deploys the static site to GitHub Pages.

## Requirements

### Requirement 1: Web Workspace Package and Steering Alignment

**User Story:** As a maintainer, I want the web app in the npm workspace package `packages/web` with the steering files pointing at it, so that the repository layout, the design-system steering and the import rules agree.

#### Acceptance Criteria

1. THE Web_App SHALL reside in the npm workspace package `packages/web` containing `index.html`, `src/`, `styles/`, `assets/` and `public/`.
2. THE Web_App SHALL import runtime code only from `@necropolis/core` and from its own modules.
3. THE Core SHALL import nothing from `packages/web`.
4. WHEN the steering alignment step runs, THE alignment step SHALL replace the `web/` line in `structure.md` with `packages/web/` and the same contents, except that `public/` is added and `audio/` is moved under it as `public/ (audio/, git-ignored)`, giving `assets/ (fonts/, img/, ASSETS.md), public/ (audio/, git-ignored)`, and SHALL name `packages/web` alongside `mcp` and `gate` in the import-rules sentence.
5. WHEN the steering alignment step runs, THE alignment step SHALL change the `fileMatchPattern` in the front matter of `design-system.md` from `web/**` to `packages/web/**` and leave the body of `design-system.md` unchanged.
6. THE steering alignment step SHALL complete before any file is created under `packages/web`.
7. THE `.gitignore` file SHALL list `packages/web/dist` and `packages/web/public/audio/`, and SHALL NOT list `.kiro` or any `.kiro` subfolder.
8. THE Web_App SHALL use no UI framework, no canvas and no WebGL.
9. THE Web_App SHALL carry the header `// SPDX-License-Identifier: AGPL-3.0-only` in every new source file.
10. THE Web_App dependencies SHALL be limited to MIT, ISC, BSD or Apache-2.0 licensed packages and SHALL be listed in `docs/third-party.md`.

---

### Requirement 2: Sample Mode

**User Story:** As a visitor, I want to try the page with a bundled sample, so that I can see the necropolis without an account, an install or an internet connection.

#### Acceptance Criteria

1. THE Web_App SHALL show the link "Try the ghost fleet sample" on the initial page.
2. WHEN the user activates the link "Try the ghost fleet sample", THE Web_App SHALL audit the bundled sample manifests and render the Scene and the Manifest_View from the resulting Audit_Result.
3. WHILE Sample_Mode is active, THE Web_App SHALL issue no network request other than the same-origin request for the Theme_Track described in Requirement 19.
4. WHILE Sample_Mode is active, THE Web_App SHALL compute package age relative to the Capture_Date, not the current date.
5. WHILE Sample_Mode is active, THE Web_App SHALL display the Capture_Date.
6. WHEN the device has no network connection, THE Web_App SHALL complete a Sample_Mode scan with the same Audit_Result as with a network connection.
7. IF Sample_Mode code attempts to fetch a URL that is not served by the fixture adapter, THEN THE Web_App SHALL fail that fetch with an error that names the URL.
8. WHEN the page is opened with the URL fragment `#sample` on first load, or the fragment changes to `#sample` (`hashchange`), THE Web_App SHALL run the sample scan and render the Scene and the Manifest_View exactly as for the link "Try the ghost fleet sample", including when the site is served under a sub-path such as `/necropolis/`.

---

### Requirement 3: Live Mode Input

**User Story:** As a developer, I want to scan my own manifest from a file or from pasted text, so that I can audit my project in the browser.

#### Acceptance Criteria

1. THE Web_App SHALL provide a file input that accepts a `requirements.txt` file or a `package.json` file.
2. THE Web_App SHALL provide a text area for pasted Manifest_Input.
3. WHEN the user activates the button "Scan the orbit" with a Manifest_Input selected or pasted, THE Web_App SHALL run the Core `audit` function in Live_Mode and render the Scene and the Manifest_View from the result.
4. WHEN a file is selected, THE Web_App SHALL derive the manifest kind from the file name `requirements.txt` or `package.json`.
5. WHEN pasted text is scanned, THE Web_App SHALL derive the manifest kind from the content: text that parses as a JSON object is `package.json`, all other text is `requirements.txt`.
6. IF the user activates "Scan the orbit" with no Manifest_Input, THEN THE Web_App SHALL show a message asking for a manifest and SHALL issue no request.
7. WHEN the Core returns warnings, THE Web_App SHALL show each warning in a warnings region below the header.
8. IF the Manifest_Input contains no recognised entries, THEN THE Web_App SHALL show the warnings and an empty Scene whose "No signal" counter is 0.
9. WHILE a Live_Mode scan is running, THE Web_App SHALL show a scan-in-progress status that is available to assistive technology.
10. THE Web_App SHALL keep Manifest_Input only in the page; THE Web_App SHALL send no Manifest_Input to any host other than the registry endpoints listed in `tech.md`.

---

### Requirement 4: Live Mode Limits, Failure Isolation and Caching

**User Story:** As a developer, I want live scans to stay within registry limits and to survive partial failures, so that one slow or missing package does not break the audit.

#### Acceptance Criteria

1. WHILE a Live_Mode scan is running, THE Web_App SHALL have at most 6 outbound requests in flight.
2. WHEN a Manifest_Input contains more than 150 packages, THE Web_App SHALL audit the first 150 packages and show the Core warning that states the number of omitted packages.
3. IF a registry request for one package fails or times out, THEN THE Web_App SHALL place that package in the "No signal" row and SHALL render all other packages from their own results.
4. IF every registry is unreachable during a Live_Mode scan, THEN THE Web_App SHALL render all packages in the "No signal" row and SHALL show a notice that suggests the sample.
5. WHEN a response for a registry URL is stored in the Session_Cache less than 24 hours before the current time, THE Session_Cache SHALL return that response without a network request.
6. WHEN a Live_Mode request succeeds, THE Session_Cache SHALL store the response in memory and in `sessionStorage` keyed by URL with a 24-hour time to live.
7. WHEN a stored Session_Cache entry is 24 hours old or older, THE Session_Cache SHALL treat the entry as absent.
8. IF `sessionStorage` is unavailable, THEN THE Session_Cache SHALL operate from memory only and SHALL show no error to the user.
9. THE Web_App SHALL issue Live_Mode requests only to the PyPI, npm and OSV.dev endpoints listed in `tech.md` and SHALL issue no request to the GitHub API.

---

### Requirement 5: Manifest Table View

**User Story:** As a user of a screen reader or a keyboard, I want a table that carries everything the scene shows, so that I can use the full audit without the scene.

#### Acceptance Criteria

1. THE Manifest_View SHALL render one row for each Scored_Package in the Audit_Result.
2. THE Manifest_View SHALL render the columns Package, Ecosystem, Pinned version, State, Last release, Signals, Advisories and Successor.
3. WHERE a package has no pinned version, THE Manifest_View SHALL show "—" in the Pinned version cell.
4. WHERE a package has no known release date, THE Manifest_View SHALL show "no signal" in the Last release cell.
5. WHERE a package has a successor, THE Manifest_View SHALL show the successor name in the Successor cell.
6. THE Manifest_View SHALL list the rows in the same order as the Scene objects: contaminated packages first, then alphabetical by name.
7. FOR ALL Audit_Result values, the set of (name, state, contaminated, advisory count) tuples shown in the Manifest_View SHALL equal the set shown in the Scene and SHALL equal the set derived from `Audit_Result.packages` (scene and table equivalence).
8. FOR ALL Audit_Result values, the state counts shown in the Scene band counters and in the text summary SHALL equal `Audit_Result.summary`.
9. WHERE column sorting is provided, THE Manifest_View SHALL sort rows by the chosen column without adding, removing or altering any row.
10. WHEN the user activates a package name in the Manifest_View, THE Web_App SHALL open the Ships_Log for that package.

---

### Requirement 6: Scene and Table Toggle, Remembered View

**User Story:** As a user, I want to switch between the scene and the table and have the page remember my choice, so that I can work in the view I prefer.

#### Acceptance Criteria

1. THE Web_App SHALL show a View_Toggle in the header that switches between the Scene and the Manifest_View.
2. WHEN the user activates the View_Toggle, THE Web_App SHALL show the chosen view and hide the other view without re-running the audit.
3. WHEN the user chooses a view, THE Web_App SHALL store the choice in `localStorage`.
4. WHEN the page loads and `localStorage` holds a view choice, THE Web_App SHALL show that view.
5. THE Web_App SHALL make "Skip to table view" the first focusable element on the page.
6. WHEN the user activates "Skip to table view", THE Web_App SHALL show the Manifest_View and move keyboard focus to it.
7. THE View_Toggle SHALL expose its current state to assistive technology.

---

### Requirement 7: Orbit Scene Rendering and Object Shapes

**User Story:** As a developer, I want each package drawn as a distinct object for its state, so that I can read the health of the dependencies at a glance.

#### Acceptance Criteria

1. THE Scene SHALL be an SVG document with a ViewBox of 1600 by 900 units that scales to the page width.
2. THE Scene SHALL render one Scene_Object for each Scored_Package in the Audit_Result.
3. WHEN a Scored_Package has state `alive`, THE Scene SHALL draw a whole ship with two `--running` lights and an `--engine` glow, with the text label of its last release year.
4. WHEN a Scored_Package has state `adrift`, THE Scene SHALL draw the hull in `--drift`, rotated by a deterministic angle between 20 and 35 degrees derived from the package name, with no lights and no engine, labelled "silent since <year>".
5. WHEN a Scored_Package has state `wreck` and an Explicit_Signal, THE Scene SHALL draw a hull broken in two, three debris pieces and a buoy plate with a `--spectre` glow, labelled "last release <year>".
6. WHEN a Scored_Package has state `wreck` and no Explicit_Signal, THE Scene SHALL draw the wreck with a dashed outline and the label "presumed lost".
7. WHEN a Scored_Package has state `unknown`, THE Scene SHALL draw a probe outline with a "?" and the label "no signal".
8. WHEN a Scored_Package is contaminated, THE Scene SHALL overlay Contamination_Rings and a badge with the advisory count, labelled "<N> advisories", or "1 advisory" when the count is 1 (singular and plural wording follow the count), on its Scene_Object regardless of state.
9. THE Scene SHALL draw 1 ring for 1 or 2 advisories, 2 rings for 3 to 5 advisories, 3 rings for 6 or more advisories and no ring for 0 advisories.
10. THE Scene SHALL distinguish every state by its own shape and its own text label, not by colour alone.
11. WHEN a package name is longer than the label width of its slot (at most 16 characters), THE Scene SHALL truncate the displayed name with an ellipsis and SHALL keep the full name in the accessible description, the tooltip and the Manifest_View. The label width of a slot is derived from its column pitch, so a dense row shows a shorter name than a sparse one.
12. THE Scene SHALL draw the release line and the advisory line of a Scene_Object only when the whole line fits the label width of its slot and the row pitch leaves room for three lines; a line left out remains available in the tooltip, the accessible description and the Manifest_View.
12. THE Scene SHALL use the colour tokens of `design-system.md` for all fills and strokes.
13. THE Web_App SHALL bundle the Cinzel and IBM Plex Mono fonts and SHALL request no font from a third-party server.
14. THE Scene SHALL render each text label at 13 px or larger.
15. WHERE the star layers are provided, THE Scene SHALL render three star layers whose positions derive from a fixed seed.

---

### Requirement 8: Bands, Labels and Counters

**User Story:** As a user, I want labelled bands with counts, so that the scene doubles as its own legend.

#### Acceptance Criteria

1. THE Scene SHALL place `alive` packages in the band "In formation", `adrift` packages in the band "Adrift", `wreck` packages in the band "Wreck" on the graveyard orbit, and `unknown` packages in the separate row "No signal".
2. THE Scene SHALL show for each band a label with the band name and the number of objects in the band, positioned at the left of the band.
3. THE Scene SHALL draw a dark planet arc rising from the bottom edge with a thin `--spectre` glow, and SHALL place the graveyard orbit just above the arc.
4. WHEN the audit completes, THE Web_App SHALL show above the Scene a text summary of the form "15 packages: 9 in formation, 3 adrift, 3 wrecks, 2 contaminated", followed by ", N no signal" when N packages are unknown, and with singular forms for a count of 1.
5. WHEN the audit completes, THE Web_App SHALL announce the text summary through an `aria-live` region.
6. WHEN a band contains no object, THE Scene SHALL still show the band label with the counter 0.

---

### Requirement 9: Deterministic Placement

**User Story:** As a user, I want objects placed without overlap and in a stable arrangement, so that every object is readable and a repeat scan looks the same.

#### Acceptance Criteria

1. THE Layout_Engine SHALL order the objects of each band with contaminated packages first and then alphabetically by name.
2. THE Layout_Engine SHALL assign slots from the object count of the band and add a small offset derived from a checksum of the package name.
3. FOR ALL Audit_Result values with 150 packages or fewer, THE Layout_Engine SHALL produce positions such that no two Scene_Objects overlap.
4. FOR ALL Audit_Result values with 150 packages or fewer, THE Layout_Engine SHALL produce positions such that every Scene_Object lies fully inside the ViewBox.
   - FOR ALL such values, no two labels visible at rest overlap and every such label lies inside the ViewBox. Label width is estimated as the character count times 8 units (the documented per-character width of the 13-unit monospace label). Labels of objects in a band with more than 60 objects show only on focus or hover and are exempt.
5. FOR ALL Audit_Result values, THE Layout_Engine SHALL produce identical positions for identical input (determinism).
6. THE Layout_Engine SHALL draw each Scene_Object at 56 px with a hit area of at least 44 px.
7. WHEN a band contains more than 60 objects, THE Layout_Engine SHALL draw the objects of that band at 32 px and THE Scene SHALL show their names while the object has keyboard focus.
8. THE Layout_Engine SHALL position objects without a runtime physics or collision solver.

---

### Requirement 10: Responsive Layout

**User Story:** As a user on a laptop or a phone, I want the scene to fit my screen, so that nothing is cut off.

#### Acceptance Criteria

1. WHEN the page width is 1280 px, THE Scene SHALL show every Scene_Object fully on screen with no overlap.
2. WHEN the page width is 390 px, THE Scene SHALL stack the bands as labelled grids and SHALL show every Scene_Object fully on screen with no overlap.
3. WHEN the page width is 390 px, THE Ships_Log SHALL slide in from the bottom of the page; WHEN the page width is larger than 390 px, THE Ships_Log SHALL slide in from the right.
4. WHILE the Ships_Log is open, THE Ships_Log SHALL leave the selected Scene_Object uncovered.
5. THE Web_App SHALL show the header with the logo, the file input, the button "Scan the orbit", the View_Toggle, the Motion toggle and, WHERE the Audio_Flag is true, the Sound_Toggle at 1280 px and at 390 px.

---

### Requirement 11: Ship's Log Evidence Dialog

**User Story:** As a developer, I want to open the evidence behind a package's state, so that I can check the facts and their sources myself.

#### Acceptance Criteria

1. WHEN the user activates a Scene_Object with a pointer, the Enter key or the Space key, THE Web_App SHALL open the Ships_Log for that package.
2. THE Ships_Log SHALL list every evidence item of the package, showing for each item the fact text, a link to its source URL and its observed-at time.
3. THE Ships_Log SHALL show the epitaph of the package.
4. WHERE the package has a successor, THE Ships_Log SHALL show the successor name and a link to the successor source URL.
5. THE Ships_Log SHALL present a successor as a suggestion and SHALL offer no action that replaces a dependency.
6. WHILE the Ships_Log is open, THE Web_App SHALL keep keyboard focus inside the Ships_Log.
7. WHEN the user presses the Escape key while the Ships_Log is open, THE Web_App SHALL close the Ships_Log and return keyboard focus to the element that opened it.
8. THE Ships_Log SHALL have the role `dialog` and an accessible name that includes the package name.
9. WHEN the epitaph is displayed, THE Web_App SHALL show the epitaph produced by the Core deterministic template without generating or altering its text.

---

### Requirement 12: Markdown Report Export

**User Story:** As a developer, I want to copy the audit as Markdown, so that I can paste it into an issue.

#### Acceptance Criteria

1. WHEN an audit result is shown, THE Web_App SHALL show an enabled "Copy report" button.
2. WHEN no audit result is shown, THE Web_App SHALL show the "Copy report" button disabled.
3. WHEN the user activates "Copy report", THE Report_Exporter SHALL write the string returned by the Core `renderMarkdown` for the current Audit_Result to the clipboard without modification.
4. WHEN the clipboard write succeeds, THE Web_App SHALL show a non-modal status message that confirms the copy.
5. IF the clipboard write is denied, THEN THE Report_Exporter SHALL fall back to a selectable text area with a copy command, and IF that also fails, THEN THE Web_App SHALL show the Markdown in a dialog for manual copy.
6. THE Web_App SHALL offer the Markdown report as the only export format.

---

### Requirement 13: Accessibility

**User Story:** As a user of a keyboard or a screen reader, I want every function of the page to be operable and described, so that I can use the necropolis without a pointer or sight.

#### Acceptance Criteria

1. THE Web_App SHALL render each Scene_Object as an element with `role="button"` and `tabindex="0"`.
2. THE Web_App SHALL order the Scene_Objects in tab order band by band, from "In formation" through "Adrift", "Wreck" and "No signal".
3. THE Web_App SHALL give each Scene_Object an accessible description in the form "<name>, <state>, <last-release phrase>, <advisory phrase>", for example "nose, wreck, last release 2 June 2015, no advisories".
4. WHEN a Scene_Object has keyboard focus and the user presses an arrow key, THE Web_App SHALL move focus to the adjacent Scene_Object within the band, and to the adjacent band at the band edge.
5. THE Web_App SHALL draw a 3 px `--running` focus ring on every focused interactive element.
6. THE Web_App SHALL make every function reachable and operable by keyboard alone.
7. THE Web_App SHALL give every text and its background a contrast ratio of at least 4.5:1.
8. THE Web_App SHALL contain no element that flashes more than 3 times per second.
9. THE Web_App SHALL give every control a visible text label or an accessible name.
10. THE Web_App SHALL expose the Manifest_View as a semantic table with header cells.

---

### Requirement 14: Motion Control

**User Story:** As a user who is sensitive to motion, I want all animation switched off on request, so that the page is calm and still.

#### Acceptance Criteria

1. THE Web_App SHALL animate only with CSS and only with the durations of `design-system.md`: fleet lights 2.4 s, engines 3 s, drifting hull plus or minus 6 degrees 40 s, debris 30 s, contamination rings 3.6 s.
2. THE Web_App SHALL show a Motion toggle that exposes its state through `aria-pressed`.
3. WHEN the user turns the Motion toggle off, THE Motion_Control SHALL stop all animations and show every object in its final state immediately.
4. WHEN the user changes the Motion toggle, THE Web_App SHALL store the choice in `localStorage`.
5. WHILE the media query `prefers-reduced-motion: reduce` matches, THE Motion_Control SHALL keep all animations stopped regardless of the Motion toggle.
6. WHERE the scan-line animation is provided, THE Web_App SHALL play it once for 2.5 s after a scan and SHALL skip it while Motion_Control has animation stopped.
7. WHERE the star layers are provided, THE Web_App SHALL animate them with a 120 s cycle.

---

### Requirement 15: Evidence-Not-Verdict Wording

**User Story:** As a developer, I want every message on the page to state evidence and not a verdict, so that a quiet package is not wrongly called dead.

#### Acceptance Criteria

1. WHEN a package has an Explicit_Signal, THE Web_App SHALL show the signal text and MAY use the word "dead" for that package.
2. WHEN a package has no Explicit_Signal and its last release is more than 24 months before the audit time, THE Web_App SHALL describe the age as "silent since <year>".
3. WHEN a package has no Explicit_Signal and its last release is more than 48 months before the audit time, THE Web_App SHALL describe the package as "presumed lost".
4. WHEN a package has state `unknown`, THE Web_App SHALL describe it as "no signal".
5. FOR ALL rendered strings of a package without an Explicit_Signal, THE Web_App SHALL render no string that contains the word "dead".
6. THE Web_App SHALL apply requirement 15 to all rendered text of the Scene, the Manifest_View, the Ships_Log, the text summary, the accessible descriptions, the tooltips and the warnings.
7. THE Web_App SHALL use the graveyard vocabulary of `product.md` and SHALL use no character, ship, name or motif from a film or a game and no third-party trademark.
8. THE Web_App SHALL use the Core thresholds configuration for the 24-month and 48-month limits and SHALL define no second copy.

---

### Requirement 16: Static Build and GitHub Pages Deployment

**User Story:** As a maintainer, I want a static build that deploys to GitHub Pages, so that the demo is public and works under a project sub-path.

#### Acceptance Criteria

1. THE Web_App build SHALL produce a static `dist/` directory with no server component.
2. THE Web_App build configuration SHALL set the Vite `base` option to `./` so that every asset URL is relative.
3. THE Web_App build SHALL bundle the sample manifests, the fixtures used by Sample_Mode and the fonts into `dist/`.
4. WHEN `dist/index.html` is opened from a sub-path, THE Web_App SHALL load all of its assets and complete a Sample_Mode scan.
5. THE Pages_Workflow SHALL be a GitHub Actions workflow that installs the dependencies, runs the build and deploys `packages/web/dist` to GitHub Pages.
6. THE repository SHALL contain no secret, token or account credential in the Web_App, the Pages_Workflow or `.kiro/settings/mcp.json`.
7. THE Web_App SHALL require no backend and no account.
8. THE Web_App build SHALL contain no AI model and no call to an AI service.
9. WHERE the Web_App uses an asset file, THE `assets/ASSETS.md` file SHALL list it with tool or source, date, prompt and licence.

---

### Requirement 17: Registry Link Safety

**User Story:** As a developer who clicks links in the Ship's log, I want every link that comes from registry data to be validated, so that a hostile package cannot send me to a script or data URL.

#### Acceptance Criteria

1. THE Web_App SHALL build a Registry_Link only from a URL that the Core Safe_URL_Helper has accepted, that is, a canonical `https:` or `http:` URL.
2. THE Web_App SHALL apply requirement 17.1 to evidence source URLs, repository URLs and successor source URLs.
3. IF a URL for a Registry_Link is missing, THEN THE Web_App SHALL render the associated text as plain text without an anchor.
4. IF a URL for a Registry_Link is not accepted by the Safe_URL_Helper, THEN THE Web_App SHALL render the associated text as plain text without an anchor.
5. THE Web_App SHALL NOT build a Registry_Link from a string that has not passed the Safe_URL_Helper.
6. WHEN the Web_App renders a Registry_Link, THE Web_App SHALL set `rel="noopener noreferrer"` on the anchor.
7. WHEN the Web_App renders a Registry_Link, THE Web_App SHALL set the anchor `href` to the canonical `href` returned by the Safe_URL_Helper.
8. FOR ALL URL strings, THE Web_App SHALL render an anchor only if the string is a clean `http:` or `https:` URL, and SHALL render no anchor with a `javascript:`, `data:`, `file:` or scheme-relative `href` (link-safety property).
9. IF the Web_App receives an Audit_Result whose URL field was not validated by the Core, THEN THE Web_App SHALL validate that field with the Safe_URL_Helper before using it.

---

### Requirement 18: No HTML Injection from Registry Data

**User Story:** As a developer who scans manifests from unknown sources, I want registry and manifest text to be shown as plain text, so that a hostile package name or message cannot inject markup or script into the page.

#### Acceptance Criteria

1. THE Web_App SHALL insert Registry_Data into the page only as text nodes or as attribute values.
2. THE Web_App SHALL create elements with DOM APIs (`createElement`, `createElementNS`) and SHALL set text with `textContent` or text nodes and attributes with `setAttribute`.
3. THE Web_App SHALL NOT use `innerHTML`, `outerHTML` or `insertAdjacentHTML` with Registry_Data.
4. THE Web_App source code under `packages/web/src` SHALL contain no use of `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` or `DOMParser` on a string derived from Registry_Data.
5. FOR ALL package names, versions, deprecation messages, summaries and epitaph parts that contain the characters `<`, `>`, `&`, `"` and `'`, THE Web_App SHALL show those characters literally and SHALL add no element or attribute to the DOM (injection property).
6. THE Web_App SHALL apply requirement 18 to the Scene, the Manifest_View, the Ships_Log, the warnings region, the text summary, the tooltips, the accessible descriptions and the Markdown fallback dialog.

---

### Requirement 19: Sound Toggle

**User Story:** As a visitor who wants atmosphere, I want an optional, off-by-default sound toggle, so that I can play a looped theme without any surprise audio and without the repository shipping a file whose licence does not allow it.

#### Acceptance Criteria

1. WHERE the Audio_Flag is true, THE Web_App SHALL show the Sound_Toggle in the header.
2. WHEN the page loads and `localStorage` holds no sound choice, THE Sound_Toggle SHALL be in the off state with `aria-pressed="false"`.
3. THE Sound_Toggle SHALL expose its state through `aria-pressed` and SHALL have the visible text label "Sound" as its accessible name.
4. THE Sound_Toggle SHALL be operable with the Enter key and the Space key and SHALL show the 3 px `--running` focus ring.
5. WHEN the user changes the Sound_Toggle, THE Web_App SHALL store the choice in `localStorage`.
6. WHEN the page loads and `localStorage` holds the on state, THE Sound_Toggle SHALL show `aria-pressed="true"` and THE Web_App SHALL start no playback until the user presses the Sound_Toggle in that session, because the browser autoplay policy forbids starting playback at load. In that case the first press of the Sound_Toggle in that session SHALL start playback and leave the Sound_Toggle in the on state, and later presses SHALL toggle normally.
7. UNTIL the user first presses the Sound_Toggle in the session, THE Web_App SHALL create no audio element and SHALL issue no request for the Theme_Track.
8. WHEN the user presses the Sound_Toggle and the Sound_Toggle is in the on state after the press (including the first press in a session that began with the on state stored in `localStorage`), THE Web_App SHALL load the Theme_Track from `audio/theme.mp3` relative to the page base and play it in a loop at a volume of 0.4.
9. WHEN the user presses the Sound_Toggle to the off state (in a session that began with the on state stored in `localStorage`, only from the second press on), THE Web_App SHALL pause playback.
10. IF the browser rejects playback or the Theme_Track fails to load after a press, THEN THE Web_App SHALL return the Sound_Toggle to the off state and SHALL show a non-modal status message that sound is unavailable.
11. WHERE the Audio_Flag is false, THE Web_App SHALL hide the Sound_Toggle, SHALL create no audio element, SHALL issue no request for the Theme_Track and SHALL write no console error or warning about the Theme_Track.
12. THE Web_App SHALL detect the Theme_Track only through the Audio_Flag and SHALL issue no probe request, including no HEAD request, to find it.
13. WHILE the media query `prefers-reduced-motion: reduce` matches, THE Sound_Toggle SHALL work as when the media query does not match, and THE Motion toggle SHALL have no effect on sound.
14. THE Web_App SHALL start no audio without a user press of the Sound_Toggle.
15. THE Sound_Toggle SHALL cause no element of the page to flash.
16. WHILE the device has no network connection and the Theme_Track is part of the loaded build, THE Web_App SHALL play the Theme_Track after a press of the Sound_Toggle.
17. THE `.gitignore` file SHALL exclude `packages/web/public/audio/` and git SHALL track no file under that path.
18. THE `packages/web/assets/ASSETS.md` file or the repository `README.md` SHALL state the Theme_Track path `packages/web/public/audio/theme.mp3`, that the file is not committed, that the Pages demo ships without it, and that the owner provides a file whose licence permits distribution before it is deployed.
19. THE Pages_Workflow SHALL run without the Theme_Track present and SHALL deploy a build whose Audio_Flag is false.

---

### Requirement 20: "How it works" Explainer

**User Story:** As a first-time visitor, I want a short plain-English explanation of what the page reads, what each object means and where the evidence comes from, so that I can trust and interpret the scene without outside help.

#### Acceptance Criteria

1. THE Web_App SHALL show an Explainer section titled "How it works" that is reachable at all times, in every mode and before any scan, as a collapsible `<details>` section below the input area.
2. THE Web_App SHALL show in the header a link "How it works" that opens the Explainer, moves keyboard focus to its summary control and scrolls it into view; WHEN the page is opened with the URL fragment `#how-it-works`, THE Web_App SHALL open the Explainer.
3. THE Explainer SHALL be real text in the DOM outside the SVG, operable with the keyboard alone, and styled only with the tokens of `design-system.md`.
4. THE Explainer SHALL state what the user provides: a `requirements.txt` file, a `package.json` file or the ghost fleet sample; direct dependencies only; and that the manifest is not uploaded anywhere, the only requests being lookups to the public registries.
5. THE Explainer SHALL state what each object means: a ship in formation is a package released within the adrift threshold; a drifting hull is a package silent for at least the adrift threshold without an explicit signal; a wreck is a package with an Explicit_Signal (for example deprecated, yanked or Inactive) or presumed lost after at least the wreck threshold of silence; Contamination_Rings are known vulnerabilities for the pinned version, with more rings for more advisories; a probe with "?" is no signal.
6. THE Explainer SHALL take both month thresholds from the Core `config` (`ADRIFT_MONTHS`, `WRECK_MONTHS`) and SHALL contain no second copy of them as a literal in the Web_App source (Requirement 15.8).
7. THE Explainer SHALL name the evidence sources PyPI, npm and OSV.dev, each as a Registry_Link built through `safeLink` to `https://pypi.org`, `https://www.npmjs.com` and `https://osv.dev` (Requirement 17).
8. THE Explainer SHALL state that the page gives evidence and not a verdict: every state comes with facts, their sources and the time they were observed, and the word "dead" is used only with an Explicit_Signal; THE Explainer SHALL NOT equate a wreck with "dead".
9. THE Explainer SHALL NOT mention the Kiro hook, `deps-gate` or the MCP gate.
10. THE Explainer SHALL be built only with `el`, `text` and `safeLink` (Requirement 18), SHALL make no network request, and SHALL leave the header fitting at 1280 px and at 390 px (Requirement 10.5).
