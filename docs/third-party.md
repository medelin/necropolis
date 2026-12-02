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
