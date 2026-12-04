# States audit: every surface, every state

Audited on 2026-12-03. Read-only: no product source was changed. Earlier audits (density, baseline-ui, improve-ui, better-interface, better-colors, better-layout) covered density and colour on the happy path. This one covers what those did not: every state a surface can be in, and why the UI still reads as "vibe coded" in them.

## How this was done

- **App:** Vite on `http://localhost:5199` in server mode against a scratch copy of the production-line sample. Some passes used mock mode (`http://localhost:5199/` without `?server`), because that is the only way to reach the Experiments and Results states without writing to the server.
- **Browser:** headless Chrome at 1280×720 and 1024×640, with its own profile, in dark and light.
- **Driving:** over CDP, with real mouse and keyboard events. Approvals went through the real MCP path, using `pnpm torvel mcp` with a token issued for this audit.
- **Scripts:** `/private/tmp/claude-501/-Users-tylergibbs-torvel/923efb6c-edd5-4430-889d-9c7a32fa026c/scratchpad/states/` (`drive.mjs`, `s01.mjs`–`s20.mjs`, `matrix.mjs`).
- **Screenshots:** `/private/tmp/claude-501/-Users-tylergibbs-torvel/923efb6c-edd5-4430-889d-9c7a32fa026c/scratchpad/states/shots/`. Below they are cited by file name only, for example `props-src_raw-dark.png`.
- **Clean-up:**
  - Every edit to the scratch model (6 inserted blocks, a rename, delete-all) was undone with ⌘Z and never saved. The tree was verified as back to 11 blocks.
  - Both agent proposals were rejected, so nothing was applied.
  - The audit token (`audit-agent-6980`) was revoked.

### Concurrent changes during the audit

Other agents were editing at the same time. This is what that affected:

- **Hot reloads.** Vite reloaded the whole page at least four times mid-script (`experiments-done-dark.png`, `cmdk-*` first attempt). Each reload dropped any run in progress. Affected states were re-shot.
- **Properties header.** It already uses a 32 px icon tile (`size-8`, `PropertiesPanel.tsx:111`), not the 64 px tile in the user's screenshot. The header is still 72 px tall for one fact (measured: identity row at y 36–108).
- **Run failure.** The 1024×640 run failed with `simulation.advance answered in an unexpected shape` (`run-failed-console-light.png`). That is a client/server contract mismatch from the concurrent work. The failure is environmental, but how the UI presents a failed run is a real finding.
- **Desktop and agent UI landed mid-audit:** the titlebar, Agent activity, approval toasts and the status strip. Those rows were re-shot after they landed (`agent-*.png`).

## 1. State inventory matrix

Legend:

| Mark  | Meaning                                                                                                  |
| ----- | -------------------------------------------------------------------------------------------------------- |
| **D** | Designed: deliberate treatment, consistent with DESIGN.md                                                |
| d     | Default: shadcn or browser default, an unconsidered composition, or present but carrying the tells in §2 |
| **B** | Broken: wrong, contradictory, clipped or misleading                                                      |
| M     | Missing: the state exists but has no treatment                                                           |
| ?     | Not reached in this session                                                                              |
| ·     | Not applicable                                                                                           |

"Error" means invalid input, or a failed run or job. "RO in run" means the read-only or "applies to next run" cue while a run is live. "Agent" covers pending approvals, conflicts and agent edits.

**Counts over 467 applicable cells:**

| Mark        | Cells | Share |
| ----------- | ----- | ----- |
| Designed    | 107   | 23%   |
| Default     | 198   | 42%   |
| Broken      | 55    | 12%   |
| Missing     | 98    | 21%   |
| Not reached | 9     | 2%    |

Not applicable: 379 cells.

The happy-path idle column is mostly D or d (14 D, 21 d, 6 B). The states a user hits when something is in motion or wrong are where the product has no design:

- Error: 18 B, 2 M.
- RO in run: 1 B, 19 M.
- Agent: 4 B, 21 M.
- Offline: 4 B, 14 M.
- Finish: 10 M.
- Disabled with reason: 19 M.
- Long names: 7 B.

| Surface                                            | Empty | Load | Idle  |  Run  | Pause | Finish | Error | Disabled+reason | RO in run | Hover | Focus | Pressed | Selected | Multi | Long  | 1024×640 | Agent/conflict | Offline |
| -------------------------------------------------- | :---: | :--: | :---: | :---: | :---: | :----: | :---: | :-------------: | :-------: | :---: | :---: | :-----: | :------: | :---: | :---: | :------: | :------------: | :-----: |
| Toolbar (identity, scenario, search, agent chip)   |   ·   |  M   |   D   |   D   |   D   |   d    | **B** |        D        |     ·     |   d   |   D   |    d    |    ·     |   ·   | **B** |    D     |     **B**      |  **B**  |
| Run controls (Run/Pause/Resume/Step/Stop/speed)    |   D   |  ·   |   D   |   D   |   D   |   d    | **B** |        D        |     ·     |   d   |   D   |    d    |    ·     |   ·   |   ·   |    D     |       ·        |    M    |
| Projects tree                                      |   D   |  M   |   D   |   D   |   d   |   d    |   ·   |        ·        |     ·     |   D   |   D   |    d    |    D     |   D   | **B** |    d     |       M        |    ·    |
| Palette panel (expanded)                           |   ·   |  ·   |   d   |   d   |   ·   |   ·    |   ·   |        M        |     M     |   d   |   d   |    d    |    ·     |   ·   |   ·   |    d     |       ·        |    ·    |
| Insert popover (A)                                 |   D   |  ·   |   d   |   M   |   ·   |   ·    |   ·   |        ·        |     M     |   D   |   D   |    D    |    D     |   ·   |   ·   |    d     |       ·        |    ·    |
| ⌘K command palette                                 |   D   |  ·   |   D   |   D   |   D   |   ·    |   ·   |        D        |     ·     |   D   |   D   |    D    |    D     |   ·   |   d   |    d     |       ·        |    M    |
| Properties: nothing selected (model)               |   ·   |  ·   | **B** |   d   |   d   |   ·    |   ·   |        ·        |     ·     |   d   |   d   |    ·    |    ·     |   ·   |   d   |    d     |       M        |    M    |
| Properties: header + live strip                    |   ·   |  ·   |   d   |   d   |   d   |   M    | **B** |        ·        |     M     |   d   |   D   |    ·    |    D     |   d   | **B** |    d     |       M        |    M    |
| Properties: Source                                 |   ·   |  ·   |   d   |   d   |   d   |   M    |   d   |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Properties: Queue                                  |   ·   |  ·   |   d   |   d   |   d   |   M    |   d   |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Properties: Service                                |   ·   |  ·   |   d   |   d   |   d   |   M    | **B** |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Properties: Delay                                  |   ·   |  ·   |   d   |   d   |   d   |   M    |   d   |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Properties: SelectOutput                           |   ·   |  ·   | **B** |   d   |   d   |   M    | **B** |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Properties: Sink                                   |   ·   |  ·   | **B** |   d   |   d   |   M    |   ·   |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Properties: ResourcePool                           |   ·   |  ·   |   d   |   d   |   d   |   M    | **B** |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Properties: Batch / Split                          |   ·   |  ·   |   d   |   d   |   d   |   M    | **B** |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Properties: MoveTo / Storage                       |   ·   |  ·   |   d   |   d   |   d   |   M    | **B** |        M        |     M     |   d   |   D   |    d    |    D     |   ·   |   ·   |    d     |       M        |    M    |
| Field: expression + unit                           |   ·   |  ·   |   d   |   d   |   ·   |   ·    |   d   |        M        |     M     |   d   |   D   |    ·    |    ·     |   ·   |   d   |    d     |       M        |    ·    |
| Field: number                                      |   ·   |  ·   |   D   |   d   |   ·   |   ·    | **B** |        d        |     M     |   d   |   D   |    ·    |    ·     |   ·   |   ·   |    d     |       M        |    ·    |
| Field: toggle (Switch)                             |   ·   |  ·   |   d   |   d   |   ·   |   ·    |   ·   |        M        |     M     |   d   |   D   |    d    |    ·     |   ·   |   ·   |    d     |       M        |    ·    |
| Field: capacity / unbounded                        |   ·   |  ·   | **B** |   d   |   ·   |   ·    | **B** |        M        |     M     |   d   |   D   |    d    |    ·     |   ·   |   ·   |  **B**   |       M        |    ·    |
| Field: segmented                                   |   ·   |  ·   |   d   |   d   |   ·   |   ·    |   ·   |        M        |     ·     |   D   |   D   |    D    |    ·     |   ·   |   d   |    d     |       M        |    ·    |
| Field: select                                      |   ·   |  ·   |   D   |   d   |   ·   |   ·    |   ·   |        M        |     ·     |   d   |   D   |    D    |    ·     |   ·   |   ·   |    d     |       M        |    ·    |
| Field: resource list                               |   d   |  ·   | **B** |   d   |   ·   |   ·    |   M   |        M        |     M     |   d   |   d   |    d    |    ·     |   ·   |   d   |    d     |       M        |    ·    |
| Field: downtime group                              |   ·   |  ·   |   d   |   d   |   ·   |   ·    | **B** |        M        |     M     |   d   |   D   |    d    |    ·     |   ·   |   ·   |    d     |       M        |    ·    |
| Field: assumption chip + menu                      |   ·   |  ·   | **B** |   d   |   ·   |   ·    |   ·   |        ·        |     M     |   d   |   D   |    d    |    M     |   ·   |   ·   |    d     |       M        |    ·    |
| Field: read-only text / block links                |   ·   |  ·   |   d   |   d   |   ·   |   ·    |   ·   |        ·        |     ·     |   d   |   d   |    ·    |    ·     |   ·   |   ·   |    d     |       ·        |    ·    |
| Process canvas: nodes                              | **B** |  ·   |   D   |   D   |   d   |   d    | **B** |        ·        |     d     |   D   |   d   |    d    |    D     | **B** |   D   |    d     |       D        |    ·    |
| Process canvas: edges + labels                     |   ·   |  ·   |   D   |   d   |   ·   |   ·    |   ·   |        ·        |     ·     |   d   |   d   |    ·    |    d     |   ·   | **B** |    ·     |       ·        |    ·    |
| Canvas overlays (zoom, minimap, legend, colour-by) |   ·   |  ·   |   d   |   d   |   ·   |   ·    | **B** |        ·        |     ·     |   D   |   d   |    ·    |    ·     |   ·   |   ·   |  **B**   |       ·        |    ·    |
| Layout                                             |   M   |  D   |   d   |   ?   |   ?   |   ·    |   ·   |        ·        |     ·     |   d   |   d   |    ·    |    D     |   ?   | **B** |    M     |       ?        |    ·    |
| 3D                                                 |   M   |  d   |   D   |   ?   |   ?   |   ·    |   ·   |        ·        |     ·     |   D   |   d   |    ·    |    d     |   ?   |   ?   |    M     |       D        |    ·    |
| Run strip (collapsed dock)                         |   ·   |  ·   |   d   |   D   | **B** |   d    | **B** |        ·        |     ·     |   d   |   d   |    d    |    ·     |   ·   |   ·   |    d     |       D        |  **B**  |
| Timeline (dock tab)                                |   D   |  D   |   D   |   D   |   D   |   D    |   D   |        D        |     ·     |   D   |   D   |    d    |    D     |   D   |   d   |    D     |       ·        |    D    |
| Dock: Run tab KPI cells                            |   D   |  ·   |   D   |   D   |   D   |   d    | **B** |        ·        |     ·     |   d   |   d   |    ·    |    ·     |   ·   |   d   |    d     |       d        |    ·    |
| Problems                                           | **B** |  ·   |   D   | **B** | **B** |   ·    |   D   |        ·        |     ·     |   d   |   d   |    d    |    D     |   ·   |   ·   |    d     |       d        |    ·    |
| Console                                            | **B** |  ·   |   d   |   D   | **B** |   ·    | **B** |        ·        |     ·     |   d   |   d   |    ·    |    ·     |   ·   | **B** |    d     |       ·        |    ·    |
| Agent activity feed                                |   D   |  ·   |   D   |   ·   |   ·   |   ·    |   d   |        ·        |     ·     |   d   |   d   |    d    |    ·     |   ·   | **B** |    d     |     **B**      |  **B**  |
| Approval toasts                                    |   ·   |  ·   |   ·   |   ·   |   ·   |   ·    |   d   |        ·        |     ·     |   ·   |   d   |    d    |    ·     |   ·   |   d   |  **B**   |     **B**      |    ·    |
| Conflict bar                                       |   ·   |  ·   |   ·   |   ·   |   ·   |   ·    |   ·   |        ·        |     ·     |   ·   |   d   |    ·    |    ·     |   ·   |   ·   |    ·     |       D        |    ·    |
| Agent access popover                               |   d   |  ·   |   d   |   ·   |   ·   |   ·    |   D   |        M        |     ·     |   d   |   D   |    ·    |    ·     |   ·   |   d   |    ·     |     **B**      |    ·    |
| Experiments: setup                                 |   d   |  D   |   D   | **B** |   M   |   D    | **B** |        M        |   **B**   |   d   |   D   |    d    |    ·     |   ·   |   ·   |    M     |       ·        |    M    |
| Experiments: progress                              |   ·   |  ·   |   ·   | **B** |   M   |   D    |   M   |        ·        |     ·     |   ·   |   ·   |    ·    |    ·     |   ·   |   ·   |    ·     |       ?        |    ·    |
| Results                                            |   d   |  D   |   ·   |   ·   |   ·   |   d    |   D   |        d        |     ·     |   D   |   d   |    ·    |    ·     |   ·   |   d   |    M     |       ·        |    ·    |
| Dialogs (shortcuts, save to folder)                |   ·   |  ·   |   d   |   ·   |   ·   |   ·    |   D   |        ·        |     ·     |   ·   |   D   |    ·    |    ·     |   ·   |   ·   |    d     |       ·        |    ·    |
| Toasts (save, errors)                              |   ·   |  ·   |   D   |   ·   |   ·   |   ·    |   D   |        ·        |     ·     |   ·   |   ·   |    ·    |    ·     |   ·   |   d   |  **B**   |       ·        |    ·    |
| Empty project                                      | **B** |  ·   |   ·   |   ·   |   ·   |   ·    |   ·   |        ·        |     ·     |   ·   |   ·   |    ·    |    ·     |   ·   |   ·   |    ·     |       ·        |    ·    |
| Boot / connecting / offline                        |   ·   |  M   |   ·   |   ·   |   ·   |   ·    | **B** |        ·        |     ·     |   ·   |   ·   |    ·    |    ·     |   ·   |   ·   |    ·     |       ·        |  **B**  |

### Key cells and their screenshots

| Cell                                  | Screenshot                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Boot, server unreachable or bad token | `boot-server-unreachable-dark.png`, `boot-bad-token-dark.png` (blank at 4 s), then `boot-offline-fallback-hover-dark.png` (sample loads at 12.3 s)                                                                                                                                                                                                 |
| Run: running, paused, failed          | `run-running-dark.png`, `run-paused-dark.png`, `run-failed-strip-light.png`, `run-failed-console-light.png`                                                                                                                                                                                                                                        |
| Dock tabs while paused                | `dock-problems-paused-dark.png`, `dock-console-paused-dark.png`, `dock-agent-paused-dark.png`                                                                                                                                                                                                                                                      |
| Properties per kind                   | `props-src_raw-dark.png`, `props-q_raw-dark.png`, `props-proc_cutting-dark.png`, `props-proc_assembly-dark.png`, `props-router_quality-dark.png`, `props-sink_shipped-dark.png`, `props-new-{Batch,Split,MoveTo,Storage,Delay,ResourcePool}-dark.png`                                                                                              |
| Properties in light                   | `props-src_raw-light.png`, `props-proc_cutting-light.png`                                                                                                                                                                                                                                                                                          |
| Field errors                          | `props-source-invalid-dark.png`, `props-service-number-invalid-dark.png`                                                                                                                                                                                                                                                                           |
| Focus                                 | `focus-1…4-dark.png`                                                                                                                                                                                                                                                                                                                               |
| Assumption menu                       | `props-assumption-menu-dark.png`                                                                                                                                                                                                                                                                                                                   |
| Overflow and selection                | `long-name-dark.png`, `multiselect-dark.png`, `props-model-dark.png`                                                                                                                                                                                                                                                                               |
| Empty model                           | `canvas-empty-dark.png`, `canvas-empty-run-dark.png`                                                                                                                                                                                                                                                                                               |
| Narrow window                         | `narrow-1024-light.png`, `narrow-1024-running-light.png`                                                                                                                                                                                                                                                                                           |
| Agent approvals and the toolbar chip  | `agent-token-created-chip-dark.png`, `agent-approval-dock-open-dark.png`, `agent-approval-dock-open-light.png`, `agent-approval-dock-collapsed-dark.png`, `agent-approval-toasts-expanded-dark.png`, `agent-rejected-settled-light.png`, `agent-chip-stale-after-revoke-dark.png`; the orchestrator's `scratchpad/shots/desktop-approval-dark.png` |
| Experiments and Results               | `experiments-setup-dark.png`, `experiments-settings-edit-dark.png`, `experiments-progress2-dark.png`, `results-empty-dark.png` (lazy skeleton), `results-filled-dark.png`, `results-details-dark.png`                                                                                                                                              |
| Layout and 3D                         | `layout-light.png` (still a skeleton at 2.5 s), `layout-selected-dark.png`, `3d-dark.png`, `3d-light.png`                                                                                                                                                                                                                                          |
| Palette, insert and ⌘K                | `palette-expanded-dark.png`, `insert-popover-dark.png`, `cmdk-open-dark.png`, `cmdk-nomatch-dark.png`                                                                                                                                                                                                                                              |
| Agent access popover                  | `dialog-agent-access-dark.png`                                                                                                                                                                                                                                                                                                                     |

## 2. Critique

Pixel figures are measured in the Properties panel at 1280×720 (panel inner width 314 px):

- label column 112 px;
- control column 170 px;
- controls 28 px tall;
- section headers 32 px;
- assumption badges 18 px;
- switches 32×18.

### The vibe-coded tells, named

These recur across surfaces. §3 kills each class at the source.

1. **Redundant encodings.** One fact is shown two or three ways:
   - Unbounded capacity: an "∞ unbounded" field, a switch, and a trailing "∞".
   - Agent scopes: the mono `write` next to "Edit the model and scenarios".
   - A pending agent change: toast, dock header, row pill and strip chip.
2. **Template headers.** An icon tile, a name, and the kind on a subtitle line take 72 px. The panel header above says "Properties" (36 px), so 108 px goes to "this is a Service called Cutting".
3. **Decorative pills.** The assumption pill with a dot ("• Estimated", "• Unknown" in red), the "waiting for you" pill on every row, and "write (approval)". Each is a coloured capsule whose meaning needs its own legend.
4. **Echo labels.** A section title repeats its only field:
   - Batch: name "Batch", kind "Batch", section "Batch size", label "Batch size" (`props-new-Batch-dark.png`).
   - Service: section "Delay time" over a field that is also "Delay time" (hidden only because it is `wide`).
   - SelectOutput: kind "SelectOutput", then section "Select output".
   - Queue: kind "Queue", then section "Queue".
5. **Inconsistent rhythm.** Gaps are 6 px between rows (`gap-1.5`), 2 px above the first row (`pt-0.5`), 4 px plus a 16 px helper line, and 12 px at section bottom. Badges are 18 px. Nothing lands on one 4 px cadence, so the eye sees ragged rows.
6. **Ambiguous toggles.** A switch next to a number input (does on mean "unbounded" or "enabled"?). A switch for a whole feature sits as a field row with its label in the label column and the switch 140 px away at the right edge.
7. **Fake units.** "true" (SelectOutput probability), "parallel" (servers), "×" (resource quantity; it reads as a clear button), "x m" / "y m".
8. **Filler copy:**
   - Sink's whole form is a sentence.
   - "Run the model to see live state" (3D popover).
   - "Baseline has no overrides. Duplicate it to try a change without touching it."
   - Experiments' intro paragraph.
   - Agent access' two paragraphs.
   - "No problems. The model is ready to run" shown during a run.
9. **Mono misuse:**
   - Raw ids as UI: `proc_cutting.downtime` in Problems (`mock-problems-dark.png`), and `Assembly.capacity` and `model.apply` in agent rows and toasts.
   - The scope keyword column in Agent access.
   - The "Run settings" summary line in mono.
   - The live strip mixing sans "Starved" with mono "0 inside 1 entered".
10. **Hard-coded data dressed as UI.**
    - Model properties show Horizon "8 h", Time unit "1 tick = 1 ms" and Seed "20261202 · pcg32-v1" from locale strings (`props.horizonValue`, `props.timeUnitValue`, `props.seedValue`), not from the model.
    - Experiments shows "6 workers" from `experiments.workers`.
11. **Decorative AI iconography.** A `Sparkles` icon heads the Results verdict (`ObjectiveVerdictNote.tsx:108`) and marks Optimization in the tree (`LeftRail.tsx:126`).
12. **Accent misuse.**
    - The unsaved dot next to the project name is violet (`Toolbar.tsx:69`, `bg-accent`). DESIGN.md says pending is amber and violet is focus or selection only.
    - Experiment progress ticks in flight are violet (`ExperimentsView.tsx:361`). DESIGN.md "Known gaps" already lists this, and it is still open.

### Properties: shared frame

- **Header** (`PropertiesPanel.tsx:110-130`):
  - A 32 px tinted icon tile, a 15 px name and an 11 px kind line, in a 72 px row under a 36 px "Properties" header.
  - The tile is `bg-accent-soft`: violet used as decoration on every selection.
  - The block id hides in a tooltip on the kind label.
  - Long names are clipped mid-glyph with no ellipsis ("CuttingCutting station 3 — laser c", `long-name-dark.png`), because the inline `Input` scrolls instead of truncating.
- **Live strip** (`PropertiesPanel.tsx:83-102`):
  - Shown only during a run, which is right.
  - It renders as "▽ Starved" in 12 px sans, then "0 inside 1 entered" in 11 px mono with no separators. That is three font treatments in one 28 px row.
  - It never shows when the run is finished or failed: after a failure the panel looks exactly like edit mode.
- **Editing during a run.** Every field stays editable, and the only cue is the canvas banner "Running a snapshot of this revision. Edits apply to the next run". At 704 px canvas width that banner wraps to two lines inside a `rounded-full` pill (`run-running-dark.png`). Properties itself says nothing.
- **Disclosure.** Sections that are "more" collapse to a bare title (Resources, Downtime, Space). A collapsed section gives no hint whether it holds anything: "Resources" looks the same with 0 or 3 pools.
- **Width.** In `props-src_raw-dark.png` the form ends at y = 348 of 667: 48% of the panel is empty. The label column truncates "Queue capacity" to "Queue capac…" because the (i) icon takes 16 px of the 112 px.
- **Multi-select** (`multiselect-dark.png`):
  - A list of names with kind labels, and no shared fields and no actions. Acceptable for AnyLogic parity.
  - The canvas, though, shows one hover card per selected node, so cards stack over the diagram. That is broken.

### Properties per block kind

- **Source** (`props-src_raw-dark.png`):
  - "Defined by" is a segmented control, "Interarrival time | Rate". The next row's label is "Interarrival", an echo of the selected segment.
  - "Max arrivals" triple-encodes unbounded: an "∞ unbounded" pseudo-field, a switch, and a trailing "∞". The switch is ambiguous: does on mean unlimited, or limit enabled?
  - The "• Estimated" pill on the Arrivals header does not say what is estimated: the interarrival distribution, the limit, or both.
  - "mean 6.0 min" helper is useful. It sits 4 px under the field while the next row starts 6 px below that, so helper rows look orphaned.
- **Queue** (`props-q_raw-dark.png`):
  - The section title "Queue" duplicates the kind line "Queue".
  - Capacity uses the same triple ∞ pattern.
  - "Queuing: FIFO" is a full-width select with three options. Fine, but the select is 170 px while the switch row above packs a 113 px field, a switch and a glyph. Left edges align, right edges do not.
  - The red "• Unknown" pill is on by default for a sample queue.
- **Service** (`props-proc_cutting-dark.png`, `props-proc_assembly-dark.png`):
  - Delay time is a wide expression field with a 20 px ghost unit select ("min ⌄") crammed inside the right edge.
  - "Servers 1 parallel": "parallel" is not a unit.
  - "Queue capac… (i) 0 entities ○ ∞": with the switch off, is 0 "no waiting room" or unset? It is not answerable from the UI.
  - Resources row (Assembly): a pool chip, a number field whose unit is "×" (it reads as a clear button), and a "−" icon (it reads as a decrement). Three controls, each misreadable.
  - Downtime: the "Failures and repairs" switch row has its label in the 112 px column and the switch at the panel's right edge. The "Imported" chip appears on the section header only once the switch is on.
  - MTBF 240 min and MTTR 25 min: values are not normalised to readable units, and hint text hides behind (i).
- **Delay** (`props-new-Delay-dark.png`):
  - Delay time plus a collapsed "Capacity" section that holds one field.
  - A new block arrives with a red "Unknown" pill, so every insert starts as an alarm.
- **SelectOutput** (`props-router_quality-dark.png`):
  - "Condition: By probability" is read-only plain text where a select is expected. It looks like a value but nothing affords that it cannot change.
  - "Probability 0.9 true": "true" as a unit is nonsense.
  - Where entities go ("True → Inspection · False → Rework") is hidden behind (i) even though it is the most useful fact on the form.
  - Two spellings of the kind ("SelectOutput" and "Select output") in a 40 px span.
- **Sink** (`props-sink_shipped-dark.png`):
  - The entire form is a section "Disposal" containing a two-line sentence.
  - No count, no link to cycle-time results. Filler.
- **ResourcePool** (`props-new-ResourcePool-dark.png`):
  - "Resource set" with a red Unknown pill.
  - "Capacity 1 units" ("1 units").
  - "Seized by: No Service uses this pool" in faint text: an empty state written as a value.
- **Batch and Split** (`props-new-Batch-dark.png`, `props-new-Split-dark.png`):
  - Name, kind, section title and field label say the same word.
  - The form is one number. The block inserts off-screen, so the canvas gives no sign anything was added.
  - "4 entities" / "Copies entities" (unit "entities" on a copy count).
- **MoveTo and Storage** (`props-new-MoveTo-dark.png`, `props-new-Storage-dark.png`):
  - MoveTo has Speed "1 m/s" and the same triple ∞ capacity. It has no path binding field, although the block's meaning is "move along a path".
  - Storage has section "Slots" with field "Capacity … slots ∞".

### Field types

- **Expression with unit** (`DistributionField`, `fields.tsx:52-117`):
  - The unit is a ghost `Select` at `h-5` (20 px) inside a 28 px field, with a 10 px chevron. Hit target and visual weight are both too small.
  - Errors (`props-source-invalid-dark.png`) render as a 5-line paragraph in the 170 px column, listing every distribution. That pushes the next row 80 px down. The input frame turns barely red, with no icon.
  - The " · Enter to apply" draft hint is appended to the mean helper, so the helper text changes meaning mid-edit.
- **Number** (`NumberInput`, `Input.tsx:107-180`):
  - An invalid draft (`-3` servers, `props-service-number-invalid-dark.png`) shows only a faint red frame. There is no message.
  - On blur it silently reverts. The user never learns the minimum.
  - Disabled (read-only fields) has no reason attached.
- **Toggle** (`toggle()`, `controls.tsx:118`): `justify-end` pushes the switch to the panel edge. With a 112 px label column that is about 150 px from its label. A switch that enables a section belongs to the section header.
- **Capacity or unbounded** (`CapacityField`, `fields.tsx:146-192`):
  - Three encodings of one boolean.
  - The pseudo-field (`fieldFrame`, `bg-surface-2`) looks like a disabled input.
  - At 1024×640 the field shrinks to 113 px beside the switch.
  - Values are kept by a `useState` "last", so the restore-on-toggle behaviour is invisible.
- **Segmented** (`SegmentedControl`): designed (raised track, selected lift). Problems:
  - The labels echo the next row's label.
  - "Interarrival time" nearly fills 170 px, so any third option would wrap.
- **Select:** shadcn default, fine. There are no disabled options with reasons.
- **Resource list** (`resources()`, `controls.tsx:160-218`):
  - Chip, then number with "×", then a "−" icon button. See Service above.
  - The empty state "No resources. Each server works alone." is good copy, but rendered faint as if disabled.
  - "Add resource pool" is a ghost select that looks like placeholder text.
- **Downtime group:** a switch, then MTBF and MTTR duration fields. The assumption chip appears only when on, so "off" has no provenance ("no downtime" is itself an assumption; Problems knows this with `problem.noDowntime`).
- **Assumption chip and menu** (`AssumptionChip`, `fields.tsx:201-230`; `props-assumption-menu-dark.png`):
  - A dot plus a word in a tinted 18 px badge.
  - The menu has four bare words: no check on the current value, no meaning per status, no source or note.
  - It is section-level, so it cannot say which field it describes.
  - It duplicates Problems ("Assembly: duration is estimated, not measured").
- **Read-only text and block links:** plain 12 px text in the control column, styled like a value. Nothing signals "derived, not editable".

### Run controls and the run strip

- **Toolbar** (`run-running-dark.png`, `run-paused-dark.png`):
  - The green Run becomes a neutral "Pause", then a green "Resume". Step, Stop and "×100" appear.
  - The cluster's width changes (Run 78 px → about 190 px group), which shifts the centred group.
  - "×100" is 12 px faint mono and gives no sign that it is a menu.
  - After a failed run the toolbar shows a green "Run" plus Step, Stop and ×100 (`narrow-1024-running-light.png`), which is a contradictory set.
- **Strip, idle.** "○ Ready 00:00:00.0" is a dead readout carrying no information. Then a bare green dot sits next to "Console": it is the server connection (`Dock.tsx:186-200`, label `sr-only`), but it reads as "console live".
- **Strip, running.** "● Running 00:03:38.3 Throughput 0.0 /h ─── WIP 1 ╱" is designed and useful.
- **Strip, paused.** A yellow ■, which is the block-state "blocked" glyph (`STATUS_DOT`, `Dock.tsx:203-210`). Run status borrows block-state shapes: failed is the "down" ✕ and ready is the "idle" ○. A user who learned ■ = blocked machine now sees ■ = paused run.
- **Strip, failed** (`run-failed-strip-light.png`):
  - "✕ Failed 00:00:00.0" with no reason, no toast, nothing in Problems, and no retry.
  - The cause is only in Console as a truncated protocol string, `simulation.advance answered in an unexpected shape at snap…`, on a row reading "1 events", with object column "—".
  - The canvas state legend card renders its "State" title with no items.
- **Strip, offline:**
  - Mid-session "Reconnecting" exists only in the collapsed strip. With the dock expanded (`offline-6s-dark.png`) there is no connection indicator at all.
  - Emulated offline did not drop the WebSocket. The code path was read, not seen.
- **Dock Run tab** (`run-dock-expanded-dark.png`):
  - The KPI cells are good: one big tabular number, a small unit, a sparkline.
  - "— min" pairs a placeholder with a unit.
  - "Service states" is cut at the dock's fold.
  - "4 events" here while Console says "0 events": the two counters disagree.

### Problems and Console

- **Problems** (`dock-problems-paused-dark.png`, `mock-problems-dark.png`):
  - The empty copy "No problems. The model is ready to run." shows while a run is paused, which is wrong for the state.
  - The rows show raw `object.field` ids right-aligned in mono.
  - Assumption warnings repeat what the section pills say, with no way to jump from pill to problem or back.
- **Console** (`dock-console-paused-dark.png`):
  - While paused mid-run it says "No events yet. Run the model to fill the log." and offers a "Run model" button.
  - The header says "0 events (latest 400 kept)", in mono, for a heading.
  - Errors are single truncated lines with no expand.

### Experiments

- **Setup** (`experiments-setup-dark.png`):
  - A 2-line intro paragraph sits above a settings summary set in mono. Mono for prose, the tell again.
  - A second green button, "Run 30 replications". DESIGN.md: "Green means Run… the only coloured button".
  - "30" contradicts the summary's "10 runs", because the count is multiplied by scenarios without saying so.
  - The parameter diff uses violet override chips, which DESIGN.md allows.
- **Edit form** (`experiments-settings-edit-dark.png`):
  - Label-left in two columns, which has a different label width from Properties.
  - The summary line stays visible above the form it summarises.
  - "Base seed" is a 300 px field for an 8-digit number.
- **Running** (`experiments-progress2-dark.png`):
  - In-flight ticks are violet (accent misuse).
  - "6 workers" is hard-coded.
  - The status line is a footnote paragraph.
  - The settings form stays editable mid-run (`experiments-progress-dark.png`), with no read-only cue.
  - The dock strip still says "Ready", because experiments are invisible to the run strip.
  - There is no pause, and no per-replication failure state.

### Results

- **Empty** (`ResultsView.tsx:66-76`): an H2, a sentence and a secondary button at the top-left of a 6xl container. The rest of the stage is blank, with no indication of what will appear.
- **Loading:** the skeleton mirrors the layout. Designed (`results-empty-dark.png` is that skeleton).
- **Filled** (`results-filled-dark.png`, `results-details-dark.png`):
  - The verdict headline is 20 px semibold, wrapped at about 450 px with 500 px of empty space beside it, and led by a ✨ icon.
  - The metadata line is mono prose ("10 replications × 3 scenarios · seeds …").
  - The KPI strip and the heat table are strong.
  - "Mean of each KPI for Assembly +1 operator" repeats the segmented picker beside it.

### Agent activity and approvals (desktop agent UI, re-shot after it landed)

The orchestrator's three points are confirmed:

1. **The toolbar chip contradicts live state.**
   - "Agents: no access" stays after a token is issued and while 2 changes wait (`agent-token-created-chip-dark.png`, `agent-approval-dock-open-dark.png`).
   - After the token is revoked, the chip still reads "audit-agent-6980: read · write (approval)" (`agent-chip-stale-after-revoke-dark.png`).
   - The chip derives from a lazily refreshed token list (`Toolbar.tsx:42`, `agentChip(source.agents, useAgentTokens())`), not from sessions and activity.
   - With a name it grows to about 250 px and squeezes the search field.
2. **One pending change surfaces five times:**
   - a toast;
   - the dock header, "2 changes waiting for you", with Show on canvas / Reject all / Accept all;
   - a row with its own "waiting for you" pill and Show on canvas / Reject / Accept;
   - the strip chip "🤖 2";
   - the dashed outline.

   With the dock open, the toast sits on top of the row's own Accept button ("Accep…" clipped at x 900, `agent-approval-dock-open-dark.png`). With the dock collapsed, two identical toasts stack over the Properties panel (`agent-approval-toasts-expanded-dark.png`): two proposals of the same `Assembly.capacity 2 → 3` are not grouped.

3. **Copy.**
   - "write (approval)" is a parenthetical status jammed into a scope chip, in amber.
   - "waiting for you" is repeated per row.
   - Row summaries truncate ("Change 1 bl…") with room to spare, because the actions take the line.
   - After rejecting, the feed says "2 requests denied", which conflates the user's rejection with a permission denial (`agent-rejected-settled-light.png`).
   - Diff rows draw a 400 px red bar for "− 2" and a green one for "+ 3": heavy chrome for one number (`mock-agent-expanded-dark.png`).

- **Offline fallback.** In the fallback sample, mock activity ("claude-code Changed 2 blocks · 1 request denied") is shown as if it happened (`boot-offline-fallback-hover-dark.png`).
- **Agent access popover** (`dialog-agent-access-dark.png`):
  - Two paragraphs before the form.
  - Mono scope names duplicated by sentences.
  - The "Ask me before each model edit" switch sits in the scope list but is a different kind of setting, and its label starts at a different x.
  - The name defaults to "claude".

### Empty states

- **Empty model** (`canvas-empty-dark.png`):
  - One centred line: "Drag blocks from the Palette and connect…".
  - The Palette is collapsed by default (density.md item 3), so the instruction points at something not on screen.
  - There is no "Insert block (A)" action, and `canvas.emptyTitle` ("Start with a Source") does not render.
  - Run is disabled with "ⓧ 3". The tree shows empty groups with no chevrons.
- **Console, Problems and Results:** see above. Agent activity's empty state (`dock-agent-paused-dark.png`) is the one designed empty: a title, a reason and the next step.

### Error and boot states

- **Unreachable server or bad token** (`boot-server-unreachable-dark.png`, `boot-bad-token-dark.png`):
  - 12.3 s of blank `bg-canvas`. `main.tsx` awaits `source.loadProject()` before rendering anything, and `index.html` has no splash.
  - Then `select.ts:42-48` silently swaps in the built-in sample with fake agent history. The only cues are "Agents: offline" in the toolbar and a red dot in the collapsed strip.
  - A user can edit and "save" a model that is not theirs.
- **Panel crash:** `PanelBoundary` has a designed fallback ("This panel hit an error", Try again). It was not triggered.
- **Save failure:** `save-errors.ts` maps causes to next steps. Designed (code). ⌘S with no changes gives no feedback (`toast-save-dark.png`); the reason exists only in ⌘K ("No changes since r1").

### Other surfaces, briefly

- **Projects tree.** The hidden kind hint is `opacity-0`, not removed (`Tree.tsx:216-227`), so it still reserves its width. "Raw material a…" and "Quality d…" truncate at 60% of the row even when nothing is shown (`first-open-dark.png`).
- **Insert popover** (`insert-popover-dark.png`):
  - 11 rows all starting "Add …".
  - The `block.*.description` strings exist but are unused.
  - The inserted block lands off-screen with no pan or flash.
- **⌘K** (`cmdk-open-dark.png`): disabled commands show their reason inline. This is the model the rest of the app should copy.
- **Process canvas:**
  - The minimap is always on and covers a third of the stage at 1024 px (`narrow-1024-light.png`).
  - The "F 12%" edge label overlaps the connector (`mock-first-dark.png`).
  - On selection, the hover card duplicates Properties.
- **Layout** (`layout-selected-dark.png`):
  - Unlabeled grey rectangles; only the selected one gets a name.
  - The floor sits offset in a sea of grid.
  - The "12 px/m" readout is a developer unit.
  - The skeleton showed for more than 2.5 s.
- **3D** (`3d-dark.png`):
  - The popover has 3 unlabeled icon buttons plus a trash icon, and "Run the model to see live state".
  - The dock has 13 icon-only buttons in one pill.
- **Narrow 1024×640** (`narrow-1024-light.png`): the view tabs clip ("Result"), and the stage is 440 px wide while Properties keeps 320 px.

## 3. Design spec for the fixes

AnyLogic familiarity stays fixed throughout:

- Properties is docked on the right, label-left forms, sections named in AnyLogic vocabulary (Arrivals, Delay time, Capacity, Resources, Downtime).
- Green Run in the toolbar.
- No eyebrows anywhere. Context goes in the heading or the line below it.

### 3.1 Field row anatomy (4 px grid)

```
┌─ 12 ─┬──── 96 label ────┬ 8 ┬──────────── control (fills, 186 at 320 px panel) ─┬─ 12 ─┐
│      │ Max arrivals     │   │ [ Unlimited | Limit ]                     h 28      │      │
│      │                  │   │ helper or error, 12 px, 1 line, h 16                 │      │
└──────┴──────────────────┴───┴─────────────────────────────────────────────────────┴──────┘
```

**Label column**

- Fixed at 96 px. It is 112 px today, but the (i) icon was what made labels truncate.
- 12 px `text-muted-foreground`, top-aligned to the control's 28 px line box.
- May wrap to 2 lines. It never truncates.
- No (i) icon in the label. A hint moves to the helper line (below).
- One test asserts that every label fits 2 lines at 96 px.

**Control column**

- Every control is 28 px tall (`h-7`): input, select, segmented track (24 px segments on a 2 px inset), the number of a list row, and the switch line box.
- A unit is either:
  - fixed: plain trailing text, 12 px `text-faint`, inside the field, 8 px right padding;
  - selectable: a trailing segment of the field, at least 40 px wide, the full 28 px tall, separated by a 1 px `line` hairline, with a 12 px chevron. Never an `h-5` ghost select.
- Units must be units. "true", "parallel" and "×" go. A count of servers has no unit; a probability shows "%" or nothing.

**Helper and error slot**

- One 16 px line under the control, 4 px above it, in the control column only. It holds, in priority order:
  1. the error;
  2. the draft hint ("Enter to apply");
  3. the derived value ("mean 6.0 min");
  4. the field hint.
- Only one message at a time, so the row height never changes between valid and invalid.
- An error is `text-danger` plus a 12 px alert icon, at most 2 lines. A long parser message is shortened to the first clause ("Unknown distribution "exponenttriangular"") and the full text goes to its tooltip.
- An invalid draft is kept, not reverted. Blur does not discard it. The field shows the error until it is fixed or Esc restores the model value. The same rule applies to `NumberInput`, whose message is generated from min/max/integer ("Whole number, 1 or more").

**Vertical rhythm**

| Gap                                    | Value | `gap-1.5` / `pt-0.5` today |
| -------------------------------------- | ----- | -------------------------- |
| Between field rows                     | 4 px  | 6 px                       |
| Between a row group and the next group | 8 px  | —                          |
| Section header height                  | 32 px | 32 px                      |
| Content inset under the section header | 4 px  | 2 px                       |
| Space at the bottom of a section       | 12 px | 12 px                      |

A row is then 28 px, or 48 px with a helper line. Badges and chips are 20 px, not 18.

**States every Control must support** (typed, see §3.7):

- editable;
- read-only with a reason: the value in plain text with a lock glyph on hover and the reason as tooltip;
- disabled with a reason;
- invalid with a message;
- agent-pending: dashed `line-strong` frame plus "proposed: 3" in the helper slot.

### 3.2 Properties header

Merge the header into the panel header. One 36 px row:

```
[kind icon 16 faint]  Cutting  Service                         [×]
```

- The name is 13 px semibold, inline-editable (frame on hover and focus), with an ellipsis when not focused.
- The kind follows the name as 12 px `text-faint`. The id is in its tooltip with a copy action.
- No tinted tile, and no separate "Properties" title. The panel's accessible name stays "Properties" through `aria-label`.
- Saves 72 px. AnyLogic's Properties view also puts name and type on one line.
- With nothing selected, the same row reads "Production line · Model".
- Model properties must bind real values or not render. Today's hard-coded `props.horizonValue`, `props.timeUnitValue`, `props.seedValue` and `experiments.workers` are deleted.

### 3.3 Status line rules

**Properties live line.** A 28 px row under the header, present only while a run exists (running, paused, finished or failed):

- running: "▽ Starved · 0 inside · 1 entered";
- finished: "Finished · 41 entered · mean 2.6 min in block";
- failed: "Run failed: see Console" as a link.

One typeface (Inter, tabular numbers), 12 px, `·` separators, the state glyph from StatusDot. Never shown idle.

**Run timeline** (`workspace/timeline/`)

- The strip carries a mini ruler once a run has recorded anything: the whole run, the recorded part, warm-up hatch, hour ticks and a foreground playhead. Drag to seek; a seek back replays the run.
- The Timeline dock tab: KPI areas (WIP, throughput, utilization), off-shift and downtime bands, one state lane per block (shape, hatch and glyph per state, so colour is never the only cue), a model-time ruler that scrubs, hover readout, click-to-select both ways, Live follow.
- Empty (no run): title, reason and Run. Starting: skeleton lanes. Failed or stopped: the recorded part stays readable with a note why seeking is off. Offline: seek and step disabled with the reason.
- The playhead is the foreground colour, never violet (violet is selection only); `timeline-palette.test.ts` keeps the accent out of the canvas palette, and the conformance scan checks the DOM ruler and strip.

**Run strip**

- Idle shows only what is actionable: Problems (when any), Console, Agent (when connected), and the expand chevron. No "Ready 00:00:00.0".
- The clock appears once a run exists, and is the one mono item.
- Run status gets its own glyphs, not block-state glyphs. Add a `RunStatusGlyph` with ▶ running, ‖ paused, ✓ finished, ! failed, ■ stopped, so ■ never means "blocked" in one place and "paused" in another.
- Failed adds its reason as text ("Run failed: server sent an unexpected frame"), with Retry and Open Console. The run controls reset to a single green Run.
- Experiments in flight show in the strip ("Compare Runs 12/30").
- The connection indicator is always present in both dock states:
  - hidden when connected, because connected is the norm;
  - "Reconnecting…" in amber text when reconnecting;
  - "Offline: edits kept locally" in danger text when offline.

  The unlabeled green dot goes.

**Copy follows run state.** Problems' empty line and Console's empty line take the run status:

- Problems while running or paused: "No problems in this model".
- Console while a run exists with no entries: "No events logged yet".

The "Run model" button shows only when idle.

### 3.4 Assumption status display

Move provenance from the section header to the field it describes:

- Render it in the helper slot, after the derived value: "mean 6.0 min · Estimated ▾". The status word is a 12 px text-button that opens a menu.
- Measured and imported are quiet (`text-faint`). Estimated is `text-warning`. Unknown is `text-warning` with a ? glyph, not danger red: an unknown input is a modelling risk, not an error.
- New blocks start as "No source", which is quiet. Unknown surfaces in Problems as a warning, and in Results as "Check assumptions" next to the verdict.
- The menu shows each status with a one-line meaning ("Measured: from time studies or data") and a check on the current value. It adds a "Source note" text field, so provenance can be written, not just tagged.
- Problems rows for assumptions link to the field and back (the field focuses and the helper flashes).
- No dot inside a pill. No pill at all.

### 3.5 Toggle vs segmented vs unbounded

**Bounded values are a typed choice**, not a switch beside a number. `Capacity` becomes:

```
Max arrivals   [ Unlimited | Limit ]
               [ 500            entities ]   ← appears only when Limit, autofocused
```

- The segmented control fills the control column.
- Choosing Limit reveals one `NumberInput` directly below in the control column, with no label, 4 px gap and the remembered last value.
- Unlimited shows no second line and no ∞ glyph. The word is the encoding.
- For Service queue capacity, Limit allows 0, and 0 shows the helper "No waiting room: blocks upstream when busy".

**Rules for choosing a control:**

| Use                     | When                                                                                                                                                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Switch                  | Only to enable a whole feature whose fields appear when on (Failures and repairs). It goes in the section header's trailing slot, labelled by the section title. Never a field row, and never next to an input. |
| Segmented               | 2–3 mutually exclusive modes, each label ≤ 12 characters, when the choice changes which fields follow (Defined by: Interarrival \| Rate; Unlimited \| Limit).                                                   |
| Select                  | 4 or more options, or long labels (Queuing, distribution templates).                                                                                                                                            |
| Read-only derived value | Plain text with no field frame, with a reason on hover. SelectOutput "Condition" becomes a Select (Probability \| Condition) once conditions exist; until then the row is removed, not shown as static text.    |

**No echo labels.** A section with exactly one field renders that field without a field label: the section title is the label. A field's label must not repeat the active segment above it ("Interarrival" goes; the row label becomes "Time").

### 3.6 Agent pending: one primary surface per state

| Situation                           | Primary surface                                                                                                                               | Secondary (count only) |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Dock collapsed, or on another tab   | One toast per agent, grouped: "audit-agent wants 2 changes", with Review and Reject all. Never one toast per proposal; identical diffs merge. | Strip chip "2"         |
| Dock open on Agent activity         | The pending rows. Toasts are suppressed and any shown are dismissed.                                                                          | Strip chip "2"         |
| Proposal touches the selected block | Properties field in the agent-pending state (§3.1), with Accept and Reject in its helper slot                                                 | Row and chip           |

- Rows lose the "waiting for you" pill. A pending row is a dashed frame plus Accept and Reject. The batch header keeps "2 changes waiting" with Accept all and Reject all.
- Toasts are positioned above the dock's top edge and inside the stage, never over Properties or the dock rows. Pass the dock height into the toaster offset.
- Toolbar chip copy and source:
  - It derives from live sessions, the token list and activity: "No agents", then "audit-agent · connected", then "audit-agent · 2 waiting".
  - Scopes go in the popover, not in the chip.
  - It is re-derived on `agents.tokens` change and on activity events, so a revoke clears it immediately.
- The chip is capped at 200 px with an ellipsis.
- "write (approval)" becomes "Edits need your approval" in the popover; in a toast it becomes the title: "audit-agent wants to edit 1 block".
- A rejection is "rejected by you". "Denied" is reserved for scope refusals.
- Diff rows: "Assembly · Capacity 2 → 3" inline with the block's display name and the field label, no colour bars. The `+`/`−` gutters stay only for added or removed objects.

### 3.7 Ranked fix list

Ranked by user harm, then by how many cells each fix flips.

**A. Boot, offline and failure: trust**

1. **Never silently load the sample when a server was requested.**
   - Render a boot screen immediately: logo, "Connecting to Torvel…", and after 3 s "Can't reach the local server" with Retry and "Open the sample (read-only)".
   - The sample loads only by explicit choice, and then shows a persistent "Sample, not saved" banner.
   - Files: `apps/web/src/main.tsx` (render before `await`), `apps/web/index.html` (inline splash), `apps/web/src/data/server/select.ts:41-48`, `apps/web/src/state/connection-store.ts`.
2. **Show why a run failed.**
   - The failed state gets its reason in the strip, an error toast with Open Console, and a Problems entry.
   - Map protocol errors to user text and keep the raw message in Console's expandable row.
   - Hide the empty legend.
   - Files: `apps/web/src/workspace/dock/Dock.tsx` (`RunState`, `STATUS_DOT`), `apps/web/src/state/run-store.ts`, `apps/web/src/workspace/dock/ConsoleLog.tsx`, `apps/web/src/workspace/Center.tsx` (legend).
3. **Connection indicator in both dock states; give run status its own glyphs.**
   - Files: `Dock.tsx` (`Connection`, `RunState`), new `RunStatusGlyph` in `packages/ui/src/StatusDot.tsx` or beside it.

**B. Properties: fields (the user's example)**

4. **Typed bounded control (§3.5).** Replace `CapacityField` with `Unlimited | Limit`, and delete `field.infinity`, `field.unbounded` and `field.unboundedToggle`. Files: `apps/web/src/workspace/properties/fields.tsx:146-192`, `controls.tsx:49`, `forms.tsx` (all `capacity()` uses), `locales/en.json`.
5. **Field row anatomy (§3.1).**
   - Label column 96 px with wrapping, and a 4 px rhythm.
   - A helper/error slot owned by `Field`.
   - Unit segment.
   - Files: `packages/ui/src/Panel.tsx` (`Field`, `Section`), `packages/ui/src/Input.tsx` (`NumberInput` keeps invalid drafts with a message; a `unit` slot variant), `apps/web/src/workspace/properties/fields.tsx` (`UnitSelect`, `DistributionField` error shortening).
6. **Properties header and live line (§3.2, §3.3).** Files: `apps/web/src/workspace/properties/PropertiesPanel.tsx:39-138`.
7. **Hard-coded model data out.** Bind Horizon, Seed and Time unit to the project, or drop the rows. Delete `props.horizonValue`, `props.timeUnitValue`, `props.seedValue` and `experiments.workers`. Files: `PropertiesPanel.tsx:265-323`, `ExperimentsView.tsx`, `en.json`.
8. **Assumption status to the field level (§3.4).** Files: `fields.tsx:194-230` (`AssumptionChip`), `forms.tsx` (`assumption` moves from `SectionSpec` to `FieldSpec`), `PropertiesPanel.tsx:149-177`, `problems-store.ts` (link targets).
9. **Per-kind clean-ups:**
   - Remove echo labels (single-field sections render label-less).
   - Fix fake units: "true", "parallel", "×", "x m"/"y m", "1 units".
   - SelectOutput shows routing targets in the helper ("90% → Inspection · 10% → Rework") and drops the static "Condition" row.
   - Sink shows live and finished counts instead of a sentence.
   - Downtime switch moves into the section header.
   - Resource rows: the pool name as a select, a quantity with no unit, and a trash icon button labelled "Remove".
   - MoveTo gets a path field.
   - Files: `forms.tsx`, `controls.tsx:118-218`, `en.json`.

**C. Agent surfaces**

10. **One surface per pending state, chip from live state, toasts out of the panels (§3.6).** Files:
    - `apps/web/src/workspace/agent/approval-toasts.tsx` (group per agent, suppress while the feed is visible);
    - `packages/ui/src/Toast.tsx` (offset from dock height);
    - `apps/web/src/workspace/Toolbar.tsx:42` (`agentChip`) and `apps/web/src/state/agent-store.ts`;
    - `apps/web/src/workspace/dock/AgentFeed.tsx` (drop the per-row pill, rejection copy, display names);
    - `apps/web/src/workspace/agent/DiffList.tsx` (no bars);
    - `apps/web/src/workspace/agent/ScopeChip.tsx`.

**D. Run-state copy and read-only**

11. **Copy follows run state.** Problems and Console empty lines and the console count source (one counter for the Run tab and Console). Files: `dock/ProblemsList.tsx`, `dock/ConsoleLog.tsx`, `dock/RunCells.tsx`.
12. **Read-only during runs and experiments.**
    - Properties shows "Editing the model; the run uses r14" once, in the live line.
    - Experiments settings lock with the reason "Settings are locked while replications run".
    - Snapshot banner copy goes to one line: "Edits apply to the next run".
    - Files: `PropertiesPanel.tsx`, `experiments/ExperimentsView.tsx`, `process/ProcessCanvas.tsx` (banner).

**E. Experiments and Results**

13. **Experiments.**
    - The Run button is the monochrome primary (green stays exclusive to toolbar Run), labelled "Run 10 replications × 3 scenarios".
    - Progress ticks use `text`/`muted` fills, not violet.
    - The settings summary is in sans.
    - The intro moves to the empty state.
    - Files: `experiments/ExperimentsView.tsx:300-380`.
14. **Results.** Drop `Sparkles`; the verdict headline spans the content width (`max-w-none`, `text-balance`); the metadata line is sans. Files: `results/ObjectiveVerdictNote.tsx:108`, `results/ResultsView.tsx`.

**F. Shell, canvas and tree**

15. **Unsaved dot to amber `warning`** (`Toolbar.tsx:69`). Optimization's tree icon becomes something that is not `Sparkles` (`LeftRail.tsx:126`).
16. **Tree hint is removed from layout when hidden** (`hidden group-hover:inline`, not `opacity-0`) (`packages/ui/src/Tree.tsx:216-227`).
17. **Empty model.**
    - Show `canvas.emptyTitle` and an "Insert block (A)" button.
    - Name Palette and ⌘K in the body only when visible.
    - Files: `process/ProcessCanvas.tsx`.
18. **Multi-select shows no per-node hover cards; insert pans to and flashes the new block** (`process/ProcessCanvas.tsx`, `BlockNode.tsx`, `workspace/insert.ts`). The insert list drops the "Add" prefix (group title "Add block" already says it) and shows `block.*.description` as a second line.
19. **Narrow window.** View tabs collapse to icons below 1100 px (density.md item 11). The minimap stays hidden unless panning. Properties floats over the stage below 1100 px.

### 3.8 Guardrails so these classes cannot come back

Per CLAUDE.md "automation over review":

- **Typed control states.** `ControlProps<V>` gains `state: { kind: "editable" } | { kind: "readOnly"; reason: string } | { kind: "disabled"; reason: string } | { kind: "pending"; proposed: V }` and `error?: string`. A Control that ignores `state` fails typecheck, because the union must be handled. `onChange: undefined` as "read-only" goes away.
- **Bounded type.** `Capacity` stays `{kind:"unbounded"} | {kind:"finite"}`, but the only control that accepts it is `bounded()`. Add a `check-ui-discipline` rule banning `<Switch` in `properties/fields.tsx` and `controls.tsx` outside `sectionToggle`.
- **Form spec tests** (extend `apps/web/test/forms.test.ts`):
  - no section whose title equals one of its field labels;
  - no field label equal to an option label of a sibling segmented control;
  - every `unit` is in an allow-list of real units;
  - every label renders in ≤ 2 lines at 96 px (measured with the kit gallery specimen in the existing both-themes render test).
- **Locale lint.** Fail on keys ending in `Value` or holding digits plus units (`props.horizonValue`, `experiments.workers`), because model data never lives in the catalogue.
- **Run status type.** `RunStatus` maps only to `RunStatusGlyph`. `StatusDot` takes `BlockState`. Today `STATUS_DOT` compiles because both are strings into StatusDot, so the mapping type must be narrowed to make that impossible.
- **State specimens.** The `/kit` gallery renders every Field control in editable, invalid, disabled-with-reason, read-only and pending, in both themes. A specimen test fails when a control lacks one.
- **E2E boot scenario** (`apps/web/e2e/scenarios/boot-unreachable.json`): `?server=1` must show `boot:error` within 4 s and never the sample tree.
- **Approval scenario:** two identical proposals produce exactly one toast. With the dock on Agent activity, zero toasts. Revoking the token clears the chip.

## Top 10

1. Boot screen, and no silent fallback to the sample (A1).
2. Failed runs say why; run status gets its own glyphs; connection always visible (A2, A3).
3. `Unlimited | Limit` typed control replaces the ∞ triple (B4).
4. Field row anatomy: 96 px wrapping labels, 4 px rhythm, one helper/error slot, unit segment, invalid drafts kept with a message (B5).
5. Properties header in one 36 px row; live line only during a run (B6).
6. Remove hard-coded model data (B7).
7. Assumption provenance per field, no pills, unknown not red (B8).
8. Agent pending: one surface per state, grouped toasts that clear the dock and Properties, chip from live state (C10).
9. Per-kind clean-ups: echo labels, fake units, SelectOutput routing, Sink, Downtime switch, resource rows (B9).
10. Run-state copy and read-only cues for Problems, Console, Experiments and Properties (D11, D12).
