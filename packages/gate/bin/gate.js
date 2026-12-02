#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
//
// Plain-JS shim. The sources import siblings as "./x.js" (NodeNext style) while the
// files on disk are "./x.ts"; Node's own resolver does not map one to the other. This
// shim installs a small synchronous resolve hook that retries a relative ".js"
// specifier as ".ts" when the ".js" file does not exist, then starts the CLI.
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

const { main } = await import("../src/cli.ts");
await main();
