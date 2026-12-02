# Third-party dependencies

All dependencies are installed locally (npm workspaces) and are MIT, ISC, BSD or Apache-2.0 licensed, compatible with AGPL-3.0-only. All are development dependencies; nothing is bundled into the shipped page except `@necropolis/core` (this repository).

| Package | Used by | Purpose | Licence |
| --- | --- | --- | --- |
| vite | packages/web | Dev server and production build | MIT |
| vitest (2.1.9) | core, gate, mcp, web | Test runner | MIT |
| jsdom | packages/web | DOM environment for tests | MIT |
| fast-check (3.22.0) | core, gate, mcp, web | Property-based tests | MIT |
| typescript | core, gate, mcp, web | Type checking | Apache-2.0 |
| @types/node | packages/core, packages/gate, packages/mcp | Node type declarations for tests | MIT |
| @modelcontextprotocol/sdk (1.32.2) | packages/mcp | MCP server and stdio transport (runtime dependency of `necropolis-mcp`) | MIT |
| zod (4.6.7) | packages/mcp | Tool schemas; peer dependency of the MCP SDK | MIT |
| ajv (^8.17.1) | packages/mcp (tests) | Validates the `audit_manifest` result against Core's `audit-schema.json` | MIT |
| ajv-formats (^3.0.1) | packages/mcp (tests) | `uri` and `date-time` formats for the schema check | MIT |

### Direct dependencies of `@modelcontextprotocol/sdk` 1.32.2 (checked in `node_modules`)

`@hono/node-server` (MIT), `ajv` (MIT), `ajv-formats` (MIT), `content-type` (MIT), `cors` (MIT), `cross-spawn` (MIT), `eventsource` (MIT), `eventsource-parser` (MIT), `express` (MIT), `express-rate-limit` (MIT), `hono` (MIT), `jose` (MIT), `json-schema-typed` (BSD-2-Clause), `pkce-challenge` (MIT), `raw-body` (MIT), `zod` (MIT), `zod-to-json-schema` (ISC). Optional peer `@cfworker/json-schema` is not installed.

## Fonts (bundled files)

Not npm dependencies. Local files in `packages/web/assets/fonts/`, never loaded from a third-party server. Both are under the SIL Open Font License 1.1, which permits bundling and redistribution with software (including AGPL-3.0 projects) provided the licence text accompanies the files. Licence texts are in `LICENSES/`; sources and dates are in `packages/web/assets/ASSETS.md`.

| Font | Files | Source | Licence |
| --- | --- | --- | --- |
| Cinzel | Regular, Bold (`.ttf`) | https://github.com/NDISCOVER/Cinzel | SIL OFL 1.1 (`LICENSES/OFL-Cinzel.txt`) |
| IBM Plex Mono | Regular, Bold (`.woff2`) | https://github.com/IBM/plex, tag v6.4.2 | SIL OFL 1.1 (`LICENSES/OFL-IBM-Plex.txt`) |
