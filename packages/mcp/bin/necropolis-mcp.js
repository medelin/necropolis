#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
//
// Plain-JS shim. Sources import siblings as "./x.js" while the files on disk are
// "./x.ts"; Node's resolver does not map one to the other. This is a copy of the
// resolve hook in packages/gate/bin/gate.js (the design keeps each package's Node
// glue separate: the gate must not import from the MCP server, and no shared
// package is introduced). Then it starts the server.
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      specifier.endsWith(".js") &&
      typeof context.parentURL === "string" &&
      context.parentURL.startsWith("file:")
    ) {
      const tsUrl = new URL(specifier.slice(0, -3) + ".ts", context.parentURL);
      const jsUrl = new URL(specifier, context.parentURL);
      if (!existsSync(fileURLToPath(jsUrl)) && existsSync(fileURLToPath(tsUrl))) {
        return nextResolve(tsUrl.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const { main } = await import("../src/server.ts");
await main();
