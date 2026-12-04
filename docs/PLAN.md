# Torvel — build plan (orchestrator-owned)

Source of truth for requirements: `docs/PRD.md`. This file fixes the decisions agents must share.
Agents: do not change a decision here without saying so in your final report.

## Decisions

- **Monorepo:** pnpm workspace, TypeScript strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ESM only, Node 24.
- **Tooling:** Vitest for tests, Biome for format + lint (`pnpm check` = biome + `tsc -b` + vitest). Every package has `src/`, `test/`, `package.json` with `"type":"module"` and exports pointing at `src/index.ts` (source-first; bundlers/tsx consume TS directly, no per-package build step).
- **Schema system:** Zod v4 in `@torvel/contracts`. External JSON Schema is generated via `z.toJSONSchema`. Parse at the boundary (file load, command input, IPC); internal code receives typed, validated values.
- **Time:** virtual clock in integer **ticks, 1 tick = 1 ms**. The model stores durations as `{ value, unit }` with unit `ms|s|min|h`; conversion to ticks happens once in the model compiler. Non-integer tick results are rounded to nearest and rejected if the rounding error > 0.5 tick is impossible (i.e. always rounded half-to-even, documented). Horizon: events with `t < horizon` are processed.
- **Event order:** binary heap keyed `(time, phase, seq)`. Phases (low runs first): `0 release/departure` → `1 failure/repair` → `2 arrival` → `3 dispatch/route`. `seq` is a monotonic counter.
- **Deterministic math:** simulation, sampling and statistics use `DetMath` (`@torvel/engine`, pure-JS fdlibm `log`/`log1p`/`exp`) instead of `Math.log/exp/pow/sin/hypot/...` or `**`, which round differently across JS engines and CPUs (V8 arm64 disagrees with fdlibm on 1.6% of `log` inputs), so a seed gives the same bits everywhere. `scripts/check-layers.mjs` rejects those calls in core `src/`; goldens in `packages/engine/test/det-math.test.ts`, `packages/experiments/test/student-t.test.ts` and `packages/fixtures/test/cross-runtime.test.ts`. Sample results did not change.
- **RNG:** PCG32 (`algorithm: "pcg32-v1"`), substream per `(replicationSeed, objectId, purpose)` via a stable string hash (FNV-1a 64 → seed/stream). Never `Math.random`.
- **IDs:** model object IDs are branded strings (`ObjectId`), human-readable slugs like `proc_assembly`, stable forever once created.
- **Project format:** directory with `project.json` (semantic model + scenarios), `layout.json` (positions/visual), `assets/`, `runs/`. Canonical serialization: sorted keys, 2-space indent, trailing newline. Atomic save (write temp + rename).
- **Commands:** single registry in `@torvel/commands`. Each command = `{ name, description, scope: 'read'|'write'|'run'|'export', input: ZodSchema, output: ZodSchema, handler }`. GUI (via server), CLI, and MCP all dispatch through the same registry. Writes take `expectedRevision`, are atomic, produce one undo step and an audit entry.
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
apps/cli              `torvel` CLI over the command registry (headless)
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

Users bring their own agent. Torvel ships **only** the MCP server (`torvel mcp`, stdio, optionally `--connect` to the open GUI session) and the CLI — no in-app agent harness, chat panel, model picker or LLM SDK dependency. PRD P1 #6 (in-app BYO-model agent UI) is out of scope. The GUI's agent features exist only to supervise external agents: Agent activity feed, approvals with diffs, per-transaction undo, scoped agent tokens and the copyable MCP config, and live/animated display of agent edits.

**Threat model for approvals (2026-12-03).** Approvals guard against agents on MCP or the CLI: those identities come from agent tokens and can never call GUI-only commands. They also guard against an agent that drives the window through OS accessibility (agent-desktop, computer use), but only in the desktop app: there `approval.accept`, `approval.reject`, `agent.create_token` and a widening `permissions.set` need a single-use proof that the main process mints after the OS confirms a person (macOS Touch ID or account password, Windows Hello). The key that signs proofs reaches the server over its stdin, never the renderer, argv or the environment. Without an OS mechanism the app falls back to a native dialog and audits the decision as `presence: "unverified"`. Issued tokens are never rendered; copying one needs the same check. In a plain browser approvals are not presence-protected, and Agent access says so. A same-user agent with a shell is out of scope: it can edit project files directly.

## Engine semantics decided against JaamSim/SimPy (2026-12-03)

From the cross-check in `docs/EXEMPLARS.md`. Each is pinned by a reference fixture in `packages/fixtures/src/reference/`. Projects need no migration: the new fields have defaults, so old files load unchanged, but **old files that relied on the previous behaviour now simulate differently** (deliberate; the new defaults are the AnyLogic-familiar ones).

- **Resource release (`processor.releaseOn`, default `"exit"`).** Units stay with the entity until it leaves the station, so an operator is busy while the part they finished is blocked (Seize–Delay–Release). `"processEnd"` restores the previous behaviour. Changed default: on the samples, operator/picker pool utilization rises 12–42 % where stations block; flow KPIs are unchanged. Fixtures `operator-held-while-blocked`, `operator-released-at-process-end`.
- **Grant order.** Freed units go to waiting requests in order of when the waiting entity entered the object it waits in, then registration order, before same-instant newcomers. Strict order: while an earlier request is short of units in a pool, no later request takes units from that pool, so a multi-unit request cannot be starved. A request waiting on another pool does not hold back a pool it is not short of. Grants are reserved until the end of the instant, then returned if unused. Fixtures `grant-order-fifo`, `grant-order-strict`, `unused-grant-returned`.
- **Failures (`downtime.clock`, `downtime.preemption`).** `clock: "calendar"` (default, unchanged: time from the previous repair) or `"busy"` (only processing time counts). `preemption: "resume"` (default, unchanged) or `"none"` (the station starts no new work, finishes what it has, then the repair starts; JaamSim's non-immediate breakdown). Kept as one `preemption` field rather than adding a parallel `onFailure`, so no contradictory combination is representable. Fixtures `availability-*`, `failure-finishes-current`, `failure-waits-for-part`, `busy-clock-hand-trace`.
- **Blocked source (`source.whenBlocked`, default `"queueAtSource"`).** Arrivals keep their configured rate and wait inside the source in order (AnyLogic Source without forced pushing). `"pauseArrivals"` is the previous behaviour: hold one entity and sample the next interarrival only after it leaves. Changed default; no sample source blocks, so sample KPIs are unchanged. Fixtures `blocked-source-queues`, `blocked-source-pauses`.

## Engine gaps closed for validation (2026-12-03)

- **Lognormal and Erlang time distributions.** `{kind: "lognormal", mean, sd, unit}`: mean and standard deviation of the duration itself (> 0; scale linearly with the unit). The log-space form `{mu, sigma}` (mu = mean of ln(value in `unit`)) is accepted at the boundary, normalised to mean = exp(mu + sigma²/2), sd = mean·sqrt(exp(sigma²) − 1), and never stored; text: `lognormal(mean, sd)`, `lognormal_log(mu, sigma)`. Sampled by inversion, exp(mu + sigma·Φ⁻¹(U)) with Wichura's AS241 quantile: one 32-bit draw per sample. `{kind: "erlang", k, mean, unit}`: k integer phases 1..1000 (the cap bounds a sample's cost), `mean` of the total, rate per phase k/mean (Ciw `Erlang(rate=k/mean, num_phases=k)`); text `erlang(k, mean)`. Sampled as −(mean/k)·Σ ln(Uᵢ) (sum of logs, no product underflow): k draws per sample. All transcendentals use DetMath, so samples are bit-identical across runtimes (golden hashes in `packages/engine/test/sampling.test.ts`). Fixtures `mg1-lognormal`, `mek1-erlang` (Pollaczek–Khinchine); Ciw model `lognormal`.
- **Blocking order (FIFO by block time).** Every flow object keeps a `WaitList` (`packages/engine/src/wait-list.ts`) of the offers it refused, one per upstream object, ordered by the time the offered entity was first refused since entering the object that holds it, then by refusal order. While the list is non-empty only its first offer may enter, so a blocked entity is overtaken neither by a later-blocked one at another station nor by a newcomer offered in the same instant (a same-instant arrival now waits in its source). Freed room wakes the first in line; each admission wakes the next. A shortest-queue router's offer waits at every target and is withdrawn everywhere once taken. No schema change. Sample and existing fixture results are unchanged; models where several stations block on one object, or a blocked feeder competed with a same-instant newcomer, can change. Fixtures `blocked-feeders-fifo`, `blocked-feeder-beats-newcomer`; Ciw model `blockorder` (finite queues may now be fed by several stations).
- **Drop when full (`queue.whenFull`, default `"block"`).** `"drop"` takes an entity offered to a full queue and removes it from the system: counted per queue (`objects.*.dropped`), system-wide (`system.dropped`, metric `system.dropped` / `object.*.dropped` for experiments) and in conservation (`... = completions + scrapped + dropped + consumed + inSystemAtEnd`), trace kind `drop`. A dropping queue never blocks its feeders. Only a dropping queue may have zero places (`capacity: {kind: "finite", value: 0}`); it then passes an entity straight to the next object if that admits it, else drops it: M/M/c/c (fixture `erlang-b-loss`, Ciw `erlangb`). Results saved before the field existed read as 0 dropped. Fixtures `queue-drops-when-full`, `mm1k-drop` (M/M/1/K closed form); Ciw model `drop` (Ciw rejection at a full entry node).
- **Priorities.** `queue.discipline` also takes `{kind: "priority", attribute, order}` (`order` `"highestFirst"` default, AnyLogic; `"lowestFirst"`, Ciw); stable, so equal ranks stay FIFO. `processor.resourcePriority` (`{attribute, order}`, optional) ranks that station's resource requests by its waiting entity's attribute before first come, first served; stations without it rank 0. The attribute must be a number attribute of every entity type (validation error otherwise). Non-preemptive in both places. A station whose next entity should compete for a shared unit while its current one is in service needs a second slot, or its request is made only after its own release. Fixtures `priority-queue-order`, `resource-priority-order`, `priority-queue-cobham`, `resource-priority-cobham` (Cobham's formula); Ciw model `priority`. PRD §6 asks only for priority routing to be defined; class-based routing already exists (`byAttribute` router), and routing sequences are not in the PRD.
- **Move To along a layout path.** `transportLink.travel` also takes `{kind: "path", path, speed}`: travel time is the drawn length of layout path `path` (sum of its segments, metres) divided by `speed`, a constant. Existing `time` and `distance` travel are unchanged. `compile`/`planRun`/experiments take the project's layout; the model hash covers the resolved length, so redrawing the path changes it. Validation error `missing_path` names the path when the layout lacks it (deleted, or no layout given) or it is drawn for another link. Properties: Move To has a "Floor path" choice (none = modelled distance); MCP/CLI edit it through `update_object` on `travel`. Fixture `transport-path` (15 m at 1.5 m/s = 10 s).
- **Deterministic math.** See Decisions: `DetMath` (now in `@torvel/contracts`, re-exported by the engine) replaces engine-specific `Math.log/exp/...`; a layer-check rule enforces it.
