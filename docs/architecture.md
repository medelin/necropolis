# Architecture

## Install-time enforcement (deps-gate)

### Hook flow

```
agent shell call
  -> Kiro PreToolUse hook `deps-gate` (.kiro/hooks/deps-gate.json, matcher `shell`)
  -> node packages/gate/bin/gate.js hook-check   (event JSON on stdin)
  -> parse the command line as text
  -> Core checkPackage() for each package it names
  -> exit 0 (allow) or exit 2 (block, message on stderr)
```

The hook runs for every shell call. `hook-check` reads `tool_input.command` from stdin and parses the whole string. A command with no install command exits 0 at once, before the Core, the cache or any network code is loaded. The gate never executes the command line.

### Exit codes

Exit code 2 is the only code that blocks a tool call. Exit code 1 does not block, and the Kiro documentation that says otherwise is wrong for kiro-cli 3.8.1. `hook-check` therefore never exits 1. An internal error in the gate is reported as a note and exits 0 (fail open). When the hook exits 2, the agent receives the gate's stderr verbatim.

### Block message

The message lists every blocked package with its evidence and, where one exists, its successor with the source URL. It ends with one sentence "Install <successor> instead." for each blocked package that has a successor, in command-line order (owner ruling, 2 December 2026). A message that names a successor and ends this way led the agent to install that successor in the probe.

### Running the gate from any directory

The gate can be called by absolute path from any working directory. With `NECROPOLIS_FIXTURES=1` it resolves the fixture files relative to its own location, not the current directory.

### Verified behaviour (kiro-cli 3.8.1, 2 December 2026)

- Hooks load only in the v3 engine. Scripted sessions must use `--v3 --trust-workspace`.
- A v2 session skips the hook silently, and the install runs.
- `--trust-all-tools` does not bypass the hook.
- Stdin carries `tool_name` (`execute_bash`), `tool_input.command` and `tool_input.cwd`. `tool_input.cwd` can be null, and then the top-level `cwd` is used.
- The agent can call an absolute path (`/usr/bin/npm install request`) and chain commands (`cd app && npm install request`). The gate parses the whole string.

### Kiro IDE: NOT YET VERIFIED (A5)

Nothing above has been checked in the Kiro IDE. Until someone runs the checklist below, treat enforcement there as unverified.

Manual checklist (status: **not yet run**):

- [ ] The `deps-gate` hook loads in the IDE.
- [ ] Matcher `shell` matches the IDE's shell tool.
- [ ] Stdin carries `tool_input.command`.
- [ ] A hook that exits 2 blocks the tool call.
- [ ] A hook that exits 1 does not block it.

### No fallback hook

No fallback agent hook exists. If the IDE check fails, a Fallback_Hook (Requirement 8.12) is added then, for the failing surface only. Enforcement on that surface would depend on the agent following the hook's prompt (Requirement 8.13). It would not be a hard block.

### Known gap: hook timeout

The hook timeout is 15 seconds. A process killed by that timeout cannot fail open from inside the gate. The effect of a hook timeout on the tool call has not been verified. To keep the risk small, the gate exits before loading the Core for commands that are not installs.
