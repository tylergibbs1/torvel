# Packages

Core packages never import UI, 3D, Electron or the DOM (`scripts/check-layers.mjs` enforces it).

| Package               | Role                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `@torvel/contracts`   | Schemas and types for models, layouts, scenarios, run settings, manifests, metrics and errors.                      |
| `@torvel/engine`      | The discrete-event engine: integer 1 ms ticks, PCG32 random substreams, blocks, metrics, history.                   |
| `@torvel/model`       | Parses, validates and compiles projects (with scenario patches) into engine models; model hashing.                  |
| `@torvel/stepper`     | The hybrid time-advance rule: fixed-step parts and an event calendar on one clock (docs/hybrid-time.md).            |
| `@torvel/sd`          | System dynamics: stocks, flows, delays, lookups, units, Euler and RK4, XMILE import and export.                     |
| `@torvel/pedestrian`  | Social force walkers on floor fields: areas, service lines, counters, density maps, track logs.                     |
| `@torvel/traffic`     | Road traffic: IDM car-following, MOBIL lane changes, signals, gap acceptance, stops, track logs.                    |
| `@torvel/abm`         | Agent-based models: statecharts, populations, messages, grid, continuous and network environments.                  |
| `@torvel/hybrid`      | Runs the process model with SD and agent parts on one clock, joined by couplings (docs/hybrid-time.md).             |
| `@torvel/experiments` | Replications on a worker pool or remote workers, confidence intervals, paired comparisons, Holm-adjusted verdicts.  |
| `@torvel/commands`    | The one command registry behind the GUI, CLI and MCP: sessions, approvals, presence, agent tokens.                  |
| `@torvel/persistence` | Atomic project saves, stored results, crash-recovery copies.                                                        |
| `@torvel/fixtures`    | The reference suite (analytical and oracle truths), the sample projects and the SD, agent and hybrid sample models. |
| `@torvel/replay`      | The offline replay page: a canvas player (top and 3D views) for one run's motion log, written by `replay.export`.   |
| `@torvel/ui`          | Design tokens and the component kit (shadcn on Base UI), generated into `docs/DESIGN.md`.                           |

| App            | Role                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`     | The workbench UI: React, React Flow, React Three Fiber, ECharts.                                                              |
| `apps/server`  | Local HTTP + WebSocket server the UI talks to.                                                                                |
| `apps/cli`     | `torvel`: every command from the terminal, JSON-first; also a single-file executable and container image (docs/PACKAGING.md). |
| `apps/mcp`     | `torvel mcp`: the MCP server for your own agent.                                                                              |
| `apps/desktop` | Electron shell; starts the server and gates approvals with Touch ID / Windows Hello.                                          |

| Tool                   | Role                                                                       |
| ---------------------- | -------------------------------------------------------------------------- |
| `tools/validation/ciw` | Cross-checks the engine against the Ciw simulator (`pnpm validate:ciw`).   |
| `tools/agent-evals`    | Realistic agent tasks with checkable outcomes, run against the MCP server. |
