# Density audit: Unbuilt workspace against Pascal editor

Audited on 2026-12-03. This is a read-only audit; no product source was changed.

- **Our app:** Vite dev server (port 5263) in server mode (`?server=&token=`) against `apps/server`, with a copy of the production-line sample (11 blocks, 10 connections). Measured in headless Chrome at 1280×720 with a fresh profile, so these are true first-open defaults, in the dark theme.
- **Pascal:** read from its source at `ref-pascal`, not run. Citations below are relative to that repo.
- **Concurrent work:** another agent is editing `three/**`, the Layout view and the canvas overlays. Those rows were measured as they stood and will change.

`docs/DESIGN.md` § "Calm by default" points here for the concrete defaults. The plan below is that list.

## How things were counted

- **Panel:** a separately framed region: the toolbar, a panel card, or a floating canvas surface such as the minimap, zoom pill or legend.
- **Control:** an outermost visible interactive element inside the viewport. That covers button, link, input, select, tab, treeitem, switch and option. Nested controls count once.
- **Text item:** a distinct element that directly holds non-empty visible text. Text on flowchart node cards is counted separately as "node text", so the model's own content is not counted as chrome.
- **Visibility test:** an element counts only if it is not hidden, not `aria-hidden`, has opacity of at least 0.05, and is not clipped out by a scroll container.
- **Pascal:** counted the same way from markup and default state. The Pascal figures are estimates, ±10%.

Script and screenshots:

- Script: `/private/tmp/claude-501/-Users-tylergibbs-unbuilt/923efb6c-edd5-4430-889d-9c7a32fa026c/scratchpad/density/count.mjs`
- Screenshots: `/private/tmp/claude-501/-Users-tylergibbs-unbuilt/923efb6c-edd5-4430-889d-9c7a32fa026c/scratchpad/density/shots/*.png`

These live in session scratch space. Copy the script into `apps/web/scripts/` if it becomes the density test proposed at the end.

## Side-by-side counts

### First open, nothing selected

|                             | Pascal (from code)                                                                                                            | Unbuilt today                                                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Framed regions              | 3: navbar, left menu with Build panel, stage. Plus 2 floating pills (canvas toolbar, bottom dock) and a 1-line shortcuts card | 6: toolbar, Projects, Palette, view tabs with stage, Run dock, Properties. Plus 2 floating (minimap, zoom pill) and the "React Flow" attribution |
| Interactive controls        | about 45–50, of which about 19 are Build tiles                                                                                | **47**: toolbar 10, left rail 19, centre 10, dock 5, Properties 3                                                                                |
| Text items (chrome)         | about 30                                                                                                                      | **105**: toolbar 11, left rail 31, centre 7, dock 26, Properties 30                                                                              |
| Node text                   | n/a (3D scene)                                                                                                                | 12, for only 4 visible blocks (3 lines per card)                                                                                                 |
| Stage share of the viewport | about 50% at 1280 wide (1280 − 188 − 360, under a 48 px bar)                                                                  | **about 34%** (704 × 440 of 1280 × 720)                                                                                                          |
| Model visible               | whole scene                                                                                                                   | **4 of 11 blocks.** The fit floor is 85%, and the stage is too narrow to show the rest                                                           |

### One block selected (Cutting)

|              | Pascal                                                                                                                                                                                                | Unbuilt today                                                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inspector    | A floating card opens **collapsed to its header**: icon, title, reset, expand, close. 0 fields until expanded (`lib/inspector-expanded.ts:12-17`). Once expanded, about 10–15 fields in open sections | The fixed Properties panel swaps to the block form. **19 controls (12 inputs)** and 26 text items in view, and more below the fold                |
| Sections     | Open once expanded. Rarely used ones start closed per node type                                                                                                                                       | Delay time, Capacity, Resources and Downtime are open; Space is closed. Helper sentences are always visible. The block id `proc_cutting` is shown |
| Whole screen | about 50 controls                                                                                                                                                                                     | **63 controls, 101 text items + 12 node text**                                                                                                    |

### During a run

|                    | Pascal | Unbuilt today                                                                                                                                               |
| ------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whole screen       | n/a    | **47 controls, 97 text items + 14 node text**                                                                                                               |
| Run-only additions | n/a    | A 6-state legend pill (2 rows), a "Running a snapshot…" banner over the nodes, live dots on every tree row, and 4 KPI cells with Service states in the dock |

### Other tabs

|                                                                                                                               | Pascal | Unbuilt today                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Layout tab (in flux)                                                                                                          | n/a    | **49 controls, 130 text items.** Rulers on both edges, an always-on 5-state legend, a canvas toolbar with 8 controls, and a scale bar                                                                                                                 |
| Experiments tab                                                                                                               | n/a    | **51 controls, 115 text items.** 6 settings fields, each with a 2–3 line help paragraph, plus a page intro paragraph                                                                                                                                  |
| Results tab, empty (no experiment yet)                                                                                        | n/a    | 43 controls, 96 text items, nearly all of it from the side panels and the dock                                                                                                                                                                        |
| Results tab, filled (counted from `ResultsView.tsx:109-243`; the automated experiment run did not finish in the audit window) | n/a    | Above the fold: title, subtitle, **3 export buttons**, a scenario picker, a KPI strip of 4 cells, and the objective verdict. Below: a KPI table (4 columns × KPIs × scenarios) with a CI note, and 3 charts. Roughly 60+ text items in the page alone |

### What these numbers say

The control count is not the problem: ours and Pascal's are about the same. The problems are:

1. **Three times the text.** On first open, 75 of our 105 text items come from three regions that do no work until the user acts:
   - the Run dock: 26 items, mostly "—" placeholders with explanations;
   - the model summary in Properties: 30 items;
   - kind labels repeated in every tree row.
2. **Twice the panels.** Pascal has two side surfaces. We have five framed panels at all times.
3. **Half the stage.** Our model gets a third of the window, and on first open the user sees 4 of 11 blocks.

## Reduction plan, ranked by impact

Rules that apply to every item:

- **Placement stays where AnyLogic users look.** The Projects tree is top-left, the Palette is below it, Properties is on the right, Problems/Console are at the bottom, and Run is the green button in the toolbar. Panel names do not change.
- **Collapsed is not removed.** Every collapsed panel keeps a one-line header or strip under its AnyLogic name, so it can be found by looking where it used to be.
- **Every panel can be summoned four ways:** clicking that header, a ⌘K entry, a menu item (`useMenuCommands`), and a shortcut.
- **Layout migration (once, for all items):**
  - Add `defaultCollapsed` to `PanelSpec` in `apps/web/src/state/panels.ts:9-21`.
  - Make `defaultLayout()` (l.55) read it.
  - Bump `LAYOUT_VERSION` to 3.
  - Extend `RETIRED_DEFAULTS` (l.31) so it records old `collapsed` defaults as well as sizes. A stored `collapsed: false` that was never chosen by the user then migrates to the new default.
  - Test this in a `panels` reducer test.

### 1. Collapse the Run dock to a slim status strip

**Impact:** −23 text, −2 controls, and about +150 px of stage height on every tab.

- **Today:**
  - `dock` is `collapsed: false`, 192 px (`state/panels.ts:21`).
  - Even when collapsed, `Shell.tsx:63-69` keeps a 46 px card holding all 4 tabs and a chevron (`dock/Dock.tsx:28-66`).
  - On first open the user sees four "—" KPI cells with explanations and a "Service states … not running" list.
- **Change:**
  - Set `dock` to `defaultCollapsed: true`.
  - Replace the collapsed rendering in `Shell.tsx:63-69` and `Dock.tsx` with a single 28 px strip containing:
    - `Problems` with a count badge, shown only when there is at least 1 problem;
    - `Console`;
    - while a run is live, one KPI: throughput as a mono number plus a mini state bar;
    - the expand chevron (⌘J).
  - Clicking `Problems` or `Console` expands the dock on that tab. Keep the AnyLogic names.
  - Auto-expand only on a new error-severity problem, or when a run ends with a result to read. Never auto-expand on Run.
- **Run tab (`dock/RunCells.tsx`):** when not running, show one line instead of 4 placeholder cells: "Press Run (F5) to see throughput, WIP, cycle time and utilization."

### 2. Show Properties only when something is selected

**Impact:** −30 text, −3 controls, and +320 px of stage width on first open.

- **Today:**
  - `Shell.tsx:77-87` always renders `properties` at 320 px.
  - With no selection it shows the model summary (`properties/PropertiesPanel.tsx:282-358`): Scenario, Simulation, Contents counts and a hint.
  - There is no toggle command for it at all, so it cannot even be collapsed.
- **Change:**
  - Add `properties` with `defaultCollapsed: true`. It opens when the selection becomes non-empty and closes on Esc or an empty selection, unless the user pinned it.
  - Render it as a floating card over the stage's right edge (`fixed`-style inside the stage, `w-80`, the `floatingSurface` token), like Pascal's `right-stack.tsx:154`. Selecting then does not reflow the canvas.
  - A pin button docks it back into the resizable column (persisted in `panels`), for AnyLogic users who want the fixed panel.
  - Add commands for it: `view.toggleProperties`, labelled "Properties", in ⌘K and the View menu.
- **Model properties** move behind a selectable model object. Clicking the project name in the toolbar, or "Main" in the Projects tree, selects the model, and Properties then shows Scenario and Simulation. Drop "Contents": the tree already lists the contents.

### 3. Collapse the Palette to its header and add an insert popover

**Impact:** −12 text, −7 controls on first open, and the Projects tree gets the full rail height.

- **Today:** `LeftRail.tsx:46-55` always shows a 300 px Palette with a search box and 6+ blocks.
- **Change:**
  - Set `palette` to `defaultCollapsed: true`. Render a 32 px header row titled "Palette" with a chevron at the bottom of the rail, where AnyLogic users look. Clicking it expands the panel in place.
  - Add an insert popover reusing `Palette()` (`LeftRail.tsx:218`). Open it from:
    - `A` or ⌘⇧A;
    - a `+` button in the canvas's bottom-left pill;
    - double-clicking empty canvas;
    - ⌘K "Add Source…".
  - The popover supports search and arrow keys, and is placed at the cursor or the canvas centre.
  - Add a `view.togglePalette` command.
  - Dragging from the expanded Palette keeps working.

### 4. Node cards: icon, name and one value

**Impact:** −8 node text for 4 cards, and every block of the sample visible on open.

- **Today:**
  - Cards are 208×68 (`process/geometry.ts:12-13`).
  - Each has three lines: name, kind label, summary or live metrics (`process/BlockNode.tsx:50-64`).
  - The fit floor is 85% (`FIT.minZoom`, `geometry.ts:24-26`).
- **Change:**
  - Drop the kind line (`BlockNode.tsx:59`). The icon already encodes the kind, and the kind shows in the hover pill, the Properties header and the tree. AnyLogic's own flowchart shows icon and name only.
  - **Editing:** show the name only. The parameter summary (`Summary`) appears on hover and selection as a tooltip.
  - **Running:** name plus one live value per kind:
    - Queue: length;
    - Service: busy/servers;
    - Sink: count;
    - Pool: in use.
    - The other metrics move to the hover card. This keeps AnyLogic's "inspect a block during the run" behaviour.
  - Shrink `NODE_H` to about 44 and `NODE_W` to about 176. Update `COLUMN_STEP` and `fitViewport`. Together with items 1–3, the 11-block sample then fits at or above the 85% floor.
  - Keep the `geometry.ts` tests green (`test/process-fit.test.ts`).

### 5. Trim the toolbar to identity, Run and search

**Impact:** 10 → 6 controls and 11 → 5 text items at rest.

- **Today (`Toolbar.tsx`), all always visible:**
  - logo, project name, revision `r1`, Scenario select;
  - undo and redo;
  - Run, Step, Stop, speed `×100`;
  - the "Model time 00:00:00.0" clock;
  - search, the "Agents: no access" chip, and theme.
- **Change:**
  - **Step, Stop, speed and clock:** render only once a run exists. That is `run.status !== "idle"`, or a clock above 0. AnyLogic's editor toolbar shows Run, and its run controls appear with the running model.
  - **Undo and redo:** move to the Edit menu, ⌘Z/⇧⌘Z and ⌘K. Pascal's navbar has neither.
  - **Revision `r1`:** move into the project-name tooltip and the title menu.
  - **Agent chip:** show only when a token exists or an agent is connected. Otherwise it lives in the overflow menu and ⌘K. The overflow menu already supports it (`toolbar-layout.ts` `OVERFLOWS`).
  - **Theme:** move to ⌘K and the View menu.
  - **Search field:** keep it, as the ⌘K affordance.
  - **Scenario select:** keep it.
- **Tests and order:** update `test/toolbar-layout.test.ts` and `COLLAPSE_ORDER` (`toolbar-layout.ts:10-20`) so the moved items are gone from the in-place set.

### 6. Canvas overlays only when relevant

**Impact:** −3 floating surfaces and −8 run-time text items.

- **Minimap** (`ProcessCanvas.tsx:279-289`): render it only while the diagram overflows the stage, and only during or 1.5 s after a pan or zoom. Add an `M` toggle to force it on.
- **Attribution:** pass `proOptions={{ hideAttribution: true }}`. React Flow is MIT; credit it in `THIRD-PARTY-NOTICES.md`.
- **Zoom pill** (`ZoomControls`, `ProcessCanvas.tsx:350`):
  - Show it on stage hover or focus-within, using `opacity-0 group-hover:opacity-100 focus-within:opacity-100`, the pattern from Pascal's `tree-node.tsx:342`.
  - Show the percentage only when it is not the fitted value.
  - ⌘+, ⌘− and ⇧1 stay.
- **Run legend** (`Center.tsx:107-115`): replace the always-on 6-state pill with:
  - a single `?` key chip, which shows the legend on hover;
  - only the states actually present on the canvas.
- **Layout legend:** the same treatment. It is in flux, so hand this to the agent working on the Layout view.
- **Snapshot banner** (`ProcessCanvas.tsx:292-299`): show it for 4 s when a run starts, and again when the user edits during a run. Not for the whole run.

### 7. Projects tree: compact at rest

**Impact:** −10 to −12 text items, and calmer run-time rows.

- **Today:** every row shows its kind label as meta (`LeftRail.tsx:89-99`). All five groups start expanded (`LeftRail.tsx:188-194`).
- **Change:**
  - **At rest:** show the kind meta only on row hover or selection.
  - **During a run:** show a dot only for non-idle states, and the count only when it is above 0.
  - **Default expansion:** keep `group:model` and `group:flow` expanded. Collapse resources, space, scenarios and experiments, but keep each group's header. AnyLogic users still find "Simulation / Parameter Variation / Compare Runs / Optimization" under Experiments in the tree.
  - Use the 28 px row height (`h-7`) Pascal uses (`tree-node.tsx:254`), if the kit `Tree` row is taller.

### 8. Properties form: essentials first, the rest one click away

**Impact:** for a selected Service, about 19 → 8 controls and 26 → 12 text items in view.

- **Today:** `SectionSpec.defaultOpen` (`properties/forms.ts:77`) is false only for Space. The form also shows:
  - helper sentences under fields, such as "Entities waiting inside this Service…";
  - the block id;
  - Duplicate and Delete buttons (`PropertiesPanel.tsx:119-134`).
- **Change:**
  - Make disclosure data-driven: replace `defaultOpen?` with `disclosure: "essential" | "more"`. "more" sections render collapsed unless they hold a non-default value (for example, Downtime is enabled). Use the existing `structurallyEqual`, `forms.ts:81`.
  - Mark the first section of each kind as essential:
    - Source: Arrivals;
    - Service: Delay time and Capacity;
    - Queue: Queue.
  - Every other section is "more".
  - Move helper sentences into an `(i)` tooltip on the label, and keep the validation messages inline.
  - Show the block id only on hover of the kind line, with a copy button.
  - Drop the Duplicate and Delete buttons. They are on ⌘D, Del, the context menu and ⌘K.
  - Extend `test/forms.test.ts` so every kind has exactly one or two essential sections.

### 9. Results lead with one answer

**Impact:** one headline above the fold instead of a header, 3 export buttons, a picker, a 4-cell strip, a table and 3 charts.

- **Today (`results/ResultsView.tsx:109-243`), in order:**
  - title, subtitle and **3 export buttons**;
  - the stale notice;
  - the KPI strip with the scenario picker;
  - the objective verdict;
  - the KPI table with a CI note;
  - 3 charts.
- **Change:**
  - **Order:**
    1. The objective verdict (`ObjectiveVerdictNote`) as the H2 sentence, for example "Buffer 16 raises throughput by 0.8/h (95% CI 0.5–1.1)".
    2. The KPI `Stat` strip for the focused scenario.
    3. "Details": the table, then the charts, collapsed by default and opened with one click. The open state is remembered per user in `ui-store`.
  - Fold the three export buttons into one `Export ▾` menu.
  - Move the CI note into the column header tooltip.
  - When there is no objective, the headline is the largest paired difference.

### 10. Experiments setup as a summary line

**Impact:** about −15 text items and 6 → 0 inputs in view.

- **Today:** `experiments/ExperimentsView.tsx` shows an intro paragraph plus 6 fields, each with a 2–3 line help paragraph.
- **Change:**
  - Show "Run settings" as one summary line, "10 runs · 168 h · common random numbers · warm-up 24 h", followed by an `Edit` button. The button expands the form.
  - Put the help text in label tooltips, and the page intro in the empty state only.
  - The green "Run N replications" button stays as the one primary action.

### 11. View tabs into the toolbar row

**Impact:** +40 px of stage height. Lower priority.

- **Today:** `Center.tsx:56-66` gives the 5 view tabs their own 40 px bar inside the stage card.
- **Change:**
  - Move the `TabsList` into the toolbar's centre slot, as an icon plus label segmented control. It collapses to icons below 1100 px through `toolbar-layout.ts`.
  - ⌘1–5 are unchanged.

## Estimated result after items 1–8

|                                   | Today          | After (estimate)                                                   | Pascal         |
| --------------------------------- | -------------- | ------------------------------------------------------------------ | -------------- |
| Framed regions, first open        | 6 + 2 floating | 3 (toolbar, Projects with a Palette header, stage) + a 28 px strip | 3 + 2 floating |
| Controls, first open              | 47             | about 30                                                           | about 45–50    |
| Text items, first open            | 105            | about 35                                                           | about 30       |
| Stage share                       | 34%            | about 65% (about 1015 × 610)                                       | about 50%      |
| Blocks visible on open            | 4 of 11        | 11 of 11                                                           | n/a            |
| Block selected: controls and text | 63 / 101       | about 38 / 48                                                      | about 50 / 35  |

## Guardrails so the density does not creep back

- **Density budget test.** Turn `scratchpad/density/count.mjs` into a test that runs `pnpm check`-adjacent in CI against the dev server and fails when first open exceeds:
  - 40 visible text items;
  - 35 controls;
  - 3 framed regions;
  - a stage share below 60%.
- **Data, not code.** Default open or closed state lives in data:
  - `PanelSpec.defaultCollapsed` and `SectionSpec.disclosure`.
  - A reviewer sees a default change as a one-line data diff, and the layout migration test forces a `LAYOUT_VERSION` bump.
- **Help text rule.** Add a `check-ui-discipline` rule: no `<p>` help text inside `properties/**` or `experiments/**` forms. Help goes through the field's `hint` prop, which renders as a tooltip.
