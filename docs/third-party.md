# Third-party dependencies

All dependencies are installed locally (npm workspaces) and are MIT, ISC, BSD or Apache-2.0 licensed, compatible with AGPL-3.0-only. All are development dependencies; nothing is bundled into the shipped page except `@necropolis/core` (this repository).

| Package | Used by | Purpose | Licence |
| --- | --- | --- | --- |
| vite | packages/web | Dev server and production build | MIT |
| vitest (2.1.9) | core, gate, web | Test runner | MIT |
| jsdom | packages/web | DOM environment for tests | MIT |
| fast-check (3.22.0) | core, gate, web | Property-based tests | MIT |
| typescript | core, gate, web | Type checking | Apache-2.0 |
| @types/node | packages/core, packages/gate | Node type declarations for tests | MIT |

## Fonts (bundled files)

Not npm dependencies. Local files in `packages/web/assets/fonts/`, never loaded from a third-party server. Both are under the SIL Open Font License 1.1, which permits bundling and redistribution with software (including AGPL-3.0 projects) provided the licence text accompanies the files. Licence texts are in `LICENSES/`; sources and dates are in `packages/web/assets/ASSETS.md`.

| Font | Files | Source | Licence |
| --- | --- | --- | --- |
| Cinzel | Regular, Bold (`.ttf`) | https://github.com/NDISCOVER/Cinzel | SIL OFL 1.1 (`LICENSES/OFL-Cinzel.txt`) |
| IBM Plex Mono | Regular, Bold (`.woff2`) | https://github.com/IBM/plex, tag v6.4.2 | SIL OFL 1.1 (`LICENSES/OFL-IBM-Plex.txt`) |
