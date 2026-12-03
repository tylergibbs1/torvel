# Unbuilt — build plan (orchestrator-owned)

Source of truth for requirements: `docs/PRD.md`. This file fixes the decisions agents must share.
Agents: do not change a decision here without saying so in your final report.

## Decisions

- **Monorepo:** pnpm workspace, TypeScript strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ESM only, Node 24.
- **Tooling:** Vitest for tests, Biome for format + lint (`pnpm check` = biome + `tsc -b` + vitest). Every package has `src/`, `test/`, `package.json` with `"type":"module"` and exports pointing at `src/index.ts` (source-first; bundlers/tsx consume TS directly, no per-package build step).
- **Schema system:** Zod v4 in `@unbuilt/contracts`. External JSON Schema is generated via `z.toJSONSchema`. Parse at the boundary (file load, command input, IPC); internal code receives typed, validated values.
- **Time:** virtual clock in integer **ticks, 1 tick = 1 ms**. The model stores durations as `{ value, unit }` with unit `ms|s|min|h`; conversion to ticks happens once in the model compiler. Non-integer tick results are rounded to nearest and rejected if the rounding error > 0.5 tick is impossible (i.e. always rounded half-to-even, documented). Horizon: events with `t < horizon` are processed.
- **Event order:** binary heap keyed `(time, phase, seq)`. Phases (low runs first): `0 release/departure` → `1 failure/repair` → `2 arrival` → `3 dispatch/route`. `seq` is a monotonic counter.
- **RNG:** PCG32 (`algorithm: "pcg32-v1"`), substream per `(replicationSeed, objectId, purpose)` via a stable string hash (FNV-1a 64 → seed/stream). Never `Math.random`.
- **IDs:** model object IDs are branded strings (`ObjectId`), human-readable slugs like `proc_assembly`, stable forever once created.
- **Project format:** directory with `project.json` (semantic model + scenarios), `layout.json` (positions/visual), `assets/`, `runs/`. Canonical serialization: sorted keys, 2-space indent, trailing newline. Atomic save (write temp + rename).
- **Commands:** single registry in `@unbuilt/commands`. Each command = `{ name, description, scope: 'read'|'write'|'run'|'export', input: ZodSchema, output: ZodSchema, handler }`. GUI (via server), CLI, and MCP all dispatch through the same registry. Writes take `expectedRevision`, are atomic, produce one undo step and an audit entry.
- **Server:** Node HTTP + WebSocket on 127.0.0.1, random port, per-session bearer token. Electron main spawns it and passes the token to the renderer through preload (contextIsolation on, nodeIntegration off, sandbox on).
- **Frontend:** React 19, Vite, Tailwind v4, TanStack Router, Zustand (UI state only), @xyflow/react for the process graph, React Three Fiber + drei for 3D, ECharts for charts, Lucide icons, Base UI primitives.
- **Experiments:** worker_threads pool, bounded concurrency = min(cores-1, 8). Paired-difference CIs with Student t.

## Packages

```
packages/contracts    zod schemas: model, layout, scenario, run manifest, metrics, commands wire types, errors
packages/engine       clock, heap, rng, distributions, object behaviors, metrics accounting  (depends: contracts)
packages/model        compile project→engine model, validation (errors/warnings with object refs), scenario overrides, hashing
packages/experiments  replications, grid search, statistics (t-CI, paired diffs), worker pool
packages/commands     command registry, transactions, undo/redo, audit log
packages/persistence  project dir read/write, migrations, canonical JSON, CSV import/export
packages/fixtures     reference models + expected results (PRD §9)
apps/server           HTTP/WS server, run orchestration, session auth
apps/cli              `unbuilt` CLI over the command registry (headless)
apps/mcp              MCP stdio server over the command registry with scopes
apps/web              React workspace
apps/desktop          Electron shell
```

Dependency rule: `engine`, `model`, `experiments`, `contracts` never import UI, Electron, or Node-only APIs beyond `worker_threads` in experiments' pool file.

## Phases

1. Scaffold + contracts + engine + model + fixtures (correctness first, PRD §6, §9 reference suite).
2. In parallel: commands/persistence/experiments/server/cli/mcp ‖ design system + web workspace.
3. Integration: web ↔ server, Electron shell, samples (production line, warehouse), reports.
4. Verification: orchestrator runs fixtures, cross-surface equivalence, browser QA of UI.

## Agent integration scope (decided 2026-12-03)

Users bring their own agent. Unbuilt ships **only** the MCP server (`unbuilt mcp`, stdio, optionally `--connect` to the open GUI session) and the CLI — no in-app agent harness, chat panel, model picker or LLM SDK dependency. PRD P1 #6 (in-app BYO-model agent UI) is out of scope. The GUI's agent features exist only to supervise external agents: Agent activity feed, approvals with diffs, per-transaction undo, scoped agent tokens and the copyable MCP config, and live/animated display of agent edits.
