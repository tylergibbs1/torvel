# Agent instructions

Torvel is an Apache-2.0 discrete-event simulation workbench for factories and warehouses, built clean-room to feel familiar to AnyLogic users. Users bring their own agent: the app has no chat, only MCP and the CLI, and both run the same command registry as the GUI.

Start here, then open the skill for your task from the table below. Run `pnpm check` before you call anything done; it must pass.

## Hard rules (and what enforces each)

1. **Clean room.** Never copy or recall a commercial simulation tool's (AnyLogic, FlexSim, Plant Simulation, Arena, Simio, AutoMod) code, help text, icons, screenshots, sample models or file formats; vendor names are nominative only. Read `docs/CLEAN-ROOM.md` first. Enforced by `pnpm check:clean-room`.
2. **Dependency licences.** No copyleft, source-available or undeclared licences in the dependency tree. Enforced by `pnpm check:licences`.
3. **Everything is a command.** GUI, CLI and MCP actions go through `packages/commands`. Enforced by `tsc -b` (a spec without scope and effects does not compile) and the tests in `apps/mcp/test`.
4. **Layers.** Engine, model, contracts, experiments and commands never import React, DOM, three or Electron. Enforced by `pnpm check:layers`.
5. **UI kit discipline.** shadcn first, no raw interactive elements, tokens only, one wheel mapping for every canvas. Enforced by `pnpm check:ui-discipline` and `pnpm check:components`.
6. **Typed text.** Every user-facing string goes through `t()`; new strings go in pending files. Enforced by `tsc -b` and `apps/web/test/messages.test.ts`.
7. **Types and boundaries.** Parse input with zod at the edge, make invalid states unrepresentable, no defensive checks deep inside. Enforced by `tsc -b` and review.
8. **Bugs get a failing test first** and a root-cause guard. Enforced by `pnpm test` and the lint bans proved by `pnpm check:lint-guards`.
9. **Formatting.** Biome formats and lints everything. Enforced by `biome check` in `pnpm check` (fix with `pnpm format`).
10. **This guide stays true.** Paths and scripts named here and in every skill exist, the table matches the skill folders, and files stay short. Enforced by `pnpm check:agents`.
11. **Product skills stay runnable.** Every tool or command a skill under `skills/` or the MCP instructions name exists, worked examples run as documented, and the embedded copy is current. Enforced by `apps/mcp/test/skills.test.ts` and `pnpm check:skills` (regenerate with `pnpm gen:skills`).

No TODO comments: fix it now or file an issue with context.

## Skills

| Skill                                       | When                                                                              |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| `.agents/skills/torvel-clean-room/SKILL.md` | Adding text, labels, icons, samples, assets, shortcuts, importers or dependencies |
| `.agents/skills/torvel-commands/SKILL.md`   | Adding or changing a command, or anything CLI and MCP expose                      |
| `.agents/skills/torvel-ui/SKILL.md`         | Building or changing UI in `apps/web` or `packages/ui`                            |
| `.agents/skills/torvel-ui-text/SKILL.md`    | Adding or changing any user-facing string                                         |
| `.agents/skills/torvel-tests/SKILL.md`      | Fixing a bug, writing tests, or adding a check                                    |

The skills under `skills/` are for agents that use Torvel, not for contributors. The MCP server serves them (`skill_reference`) and so does `torvel skill`.

## Reference

- `docs/PRD.md` product goals, `docs/UI-ARCHITECTURE.md` UI rules, `docs/DESIGN.md` design system, `docs/audits/tool-design.md` agent surface.
- `SECURITY.md` what counts as a vulnerability, `DISCLAIMER.md` what results do and do not promise.
