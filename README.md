# Unbuilt

Run it before you build it. An open-source, local-first discrete-event simulation workbench for factories and warehouses.

Status: early development. Requirements live in [docs/PRD.md](docs/PRD.md); shared architecture decisions in [docs/PLAN.md](docs/PLAN.md).

## Packages

| Package              | Role                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `@unbuilt/contracts` | Zod schemas and types: model, layout, scenarios, run settings, manifests, metrics, snapshots, errors. JSON Schema export. |
| `@unbuilt/engine`    | Pure TypeScript DES engine: event heap, PCG32 substreams, object behaviors, metrics, snapshots. No Node APIs.             |
| `@unbuilt/model`     | Parse, validate and compile projects (with scenario patches) into engine models; model hashing; run planning.             |
| `@unbuilt/fixtures`  | PRD §9 reference verification suite and the `production-line` and `warehouse` sample projects.                            |

## Develop

Requires Node 24 and pnpm (via corepack).

```sh
corepack pnpm install
corepack pnpm check    # biome + tsc -b + vitest
corepack pnpm test
corepack pnpm format
```

## Project format

A project is a folder you can keep in version control:

| Path           | Content                                                                                        | Commit it? |
| -------------- | ---------------------------------------------------------------------------------------------- | ---------- |
| `project.json` | Model, scenarios and run settings. Canonical JSON: sorted keys, 2-space indent, final newline. | Yes        |
| `layout.json`  | Positions and visuals.                                                                         | Yes        |
| `assets/`      | Imported files (3D models, images, CSV data).                                                  | Yes        |
| `runs/`        | Stored results, one folder per run or experiment (see below).                                  | No         |
| `.gitignore`   | Written on first save if the folder has none.                                                  | Yes        |

Each stored result is `runs/<id>/manifest.json` plus `summary.json`, where the id is `run_…` or `exp_…` with a millisecond timestamp. The newest 50 are kept (`unbuilt serve --keep-results <n>`); `results.list` and `results.get` read them back after reopening.

Saves are atomic (temp file, fsync, rename, directory fsync) and skip files whose bytes did not change. The canonical project hash (`hashProjectDir`) covers `project.json`, `layout.json` and `assets/` only, so stored results never change it.

The `.gitignore` Unbuilt writes:

```gitignore
# Unbuilt: stored simulation results are regenerable from the model.
runs/
# Temp files left by an interrupted save.
.*.tmp
```

Crash-recovery copies of unsaved work never go into the project folder. They live in the per-user app data folder as `recovery/<sha256(absolute project path)>.json`: `~/Library/Application Support/Unbuilt` on macOS, `%APPDATA%\Unbuilt` on Windows, `$XDG_DATA_HOME/Unbuilt` (default `~/.local/share/Unbuilt`) on Linux, or `$UNBUILT_DATA_DIR` when set. `project.open` offers a copy only when it is newer than the saved `project.json`.

## Agents

The local server prints a GUI session token with full access. External agents get their own token from the GUI (`agent.create_token {name, scopes, requireApproval}`); every request made with it acts as `mcp:<name>` with exactly those scopes, whatever the request claims. Connect an MCP client with `unbuilt mcp --connect <url> --token <agent token>`; without `--connect`, `unbuilt mcp --allow write,run` runs a local session.

## Simulation semantics in brief

- Time is integer ticks of 1 ms. Durations are converted once, rounded half-to-even. Events with `t < horizon` are processed.
- Simultaneous events run by phase: departures, then failures/repairs/shift changes, then arrivals, then dispatch; ties by insertion order.
- A finished entity keeps its processing slot until downstream accepts it. Multi-resource requests are acquired atomically.
- Failures preempt processing; repaired stations resume with the remaining time. Shifts are non-preemptive.
- Statistics cover `[warmup, horizon)`; every metric's definition is recorded in the run manifest.

## License

Apache-2.0. See [LICENSE](LICENSE).
