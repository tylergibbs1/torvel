---
name: torvel-commands
description: Use when adding or changing a command in packages/commands, or anything the GUI, CLI or MCP server exposes.
---

# Commands

Everything the GUI, the CLI and the MCP server can do is one command in the registry (`packages/commands`). Never add a GUI-only, CLI-only or MCP-only code path for an action.

## Adding a command

1. Write the spec in the area file under `packages/commands/src/commands/` (model, simulation, experiment, results, scenario, project, history, workspace, system, agents).
2. Inputs and outputs are zod schemas. Parse at the boundary; the handler receives typed, validated data. Make invalid states unrepresentable in the schema rather than checking inside the handler.
3. Declare the scope (`read`, `write`, `run`, `export`) and the effects. The type refuses a spec without them; tool annotations are derived from them.
4. Write `use` (one line: when an agent should call it) and at least one example input. The MCP tool description is generated from these.
5. Write commands that change the model stage their change and commit once, so a failed command leaves `applied: false` and one undo step undoes a success.
6. Errors use an `ErrorCode`; the `RECOVERY` table in `packages/commands/src/errors.ts` gives every code its `retry` and `next` text, and the type forces an entry for a new code.
7. A command that needs a human (approvals, tokens, widening permissions) gets a `presence` rule; see `packages/commands/src/presence.ts`.
8. GUI label: `cmd.<id>` in a pending locale file (see the `torvel-ui-text` skill).

## Where it shows up

- MCP tool names replace `.` with `_` (`model.apply` becomes `model_apply`). Product skills under `skills/` and the MCP server instructions may name only real tools; a test fails otherwise.
- `docs/UI-ARCHITECTURE.md` §1 is the binding rule. `docs/audits/tool-design.md` records the agent surface and its token budget.

## Checks

`tsc -b` (spec completeness), `pnpm check:layers` (commands never import React, DOM or Electron), and the tests in `packages/commands/test` and `apps/mcp/test`.
