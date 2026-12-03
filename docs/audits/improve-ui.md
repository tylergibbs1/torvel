# Improve UI audit: Unbuilt web workspace

Written against: unavailable (`/Users/tylergibbs/unbuilt` is not a git repository). Audited 2026-12-02 on the Vite dev server (`http://localhost:5199`), Chrome viewport 1512×768, both themes.

This is a read-only audit. No product source was changed. Each plan below is self-contained. Execute them independently, in any order.

## Design language

- **Audited surface:** `apps/web` workspace shell (`src/workspace/Shell.tsx`): Toolbar, LeftRail (Projects tree and Palette), Center tabs (Process, Layout, 3D, Experiments, Results), Properties panel, bottom dock (Run, Problems, Console, Agent activity), and the ⌘K CommandPalette. Kit: `packages/ui/src` (tokens, Stat, Kbd, shadcn adapters).
- **Design sources:** `docs/DESIGN.md` (tokens, type, geometry, "Familiar to AnyLogic users"), `docs/UI-ARCHITECTURE.md` (marked binding: shadcn first, kit discipline, typed strings, data-handles), `docs/PRD.md` §5, and `packages/ui/CUSTOM-COMPONENTS.md`.
- **Documented decisions used here:**
  - DESIGN.md Tokens: state colours "used as small dots/bars only". Isometric reference: "colour reserved for state".
  - DESIGN.md Type: "sizes 11/12/13/15/20/32/56". "Mono only for values, IDs, timestamps" (instrument panels bullet), and mono for "values, IDs, sim clock, logs".
  - DESIGN.md "What we took": "Results and run panel lead with one big tabular number per KPI, unit set small and muted."
  - DESIGN.md Layout reference: Layout view uses a metric floor grid with tiny coordinate labels at edges. The "Familiar" section requires the block display labels (SelectOutput, ResourcePool, and so on) to be visible.
  - UI-ARCHITECTURE §3: one typed `tokens.ts`, no arbitrary values, enforced by a `pnpm check` script.
- **Governing owners and consumers:** `packages/ui/src/tokens.ts`, which generates `tokens.css` and is mapped by `packages/ui/src/styles.css`. Consumers are every `text-*`, `bg-*` and `cssVar()` call in `apps/web/src/workspace/**`. The `apps/web/scripts/check-ui-discipline.ts` script enforces kit discipline in `pnpm check`.
- **Explicit exceptions:** None documented. `CUSTOM-COMPONENTS.md` justifies custom components but grants no token or typography exceptions.

## Findings

All five findings were checked against both rendered evidence and source. Candidates rejected after vetting are listed at the end.

| #   | Problem                                                                                                                                                                                                                                  | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Proposed change                                                                                                                                                                                                         | Scope                                         | Confidence |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------- |
| 1   | In Results, the scenario series colours reuse state colours. "Buffer 16" is drawn in Starved blue right next to the Utilization-by-state chart, whose legend uses the same blue for "Starved". A fourth scenario would get Setup purple. | Contract: DESIGN.md says state colours are "used as small dots/bars only" and "colour reserved for state". Runtime: `apps/web/src/workspace/results/ResultsView.tsx:30` `SERIES = ["text-muted","brand","state-starved","state-setup"]` feeds the KPI-table dots (l.219), the DotStrip (l.254), the WIP chart (l.416) and the histogram (l.481). `utilizationOption` (l.358-363) uses `state-starved` for Starved on the same screen. Seen rendered in both themes.                                                                      | Replace the state tokens in `SERIES` with non-state tokens from the existing palette: `["text-muted","brand","text","text-faint"]`. Index them through a typed helper so the series can never fall back to a non-token. | Results tab (KPI table, WIP chart, histogram) | High       |
| 2   | Below-scale type sizes. `tokens.ts` adds a 10 px size that is not in the documented scale, and the Layout SVG hard-codes 9 px and 10 px text (ruler labels, the corner "m", path labels, block kind labels).                             | Contract: DESIGN.md "sizes 11/12/13/15/20/32/56". Runtime: `packages/ui/src/tokens.ts` `fontSize[10]` → `styles.css:92` `--text-10` → `text-10` in `BlockNode.tsx:70,76` (router T/F), `edges.tsx:103` (edge % chip) and `LayoutView.tsx:490` (scale bar). Literal `fontSize={9}` at `LayoutView.tsx:427,442,449` and `fontSize={10}` at `:334,:397`. At the default 55 % canvas zoom the 10 px T/F labels render at about 5.5 px.                                                                                                       | Remove the `10` step from `fontSize` and move every consumer to `11`. Add a discipline rule so SVG `fontSize` literals and sizes outside the scale cannot come back.                                                    | Process canvas, Layout view, kit tokens       | High       |
| 3   | Layout labels are covered or missing. "Conveyor 1 · 9.5 m" is clipped by the Cutting footprint (it renders as "onveyor 1"). Connector lines cross the area label "Assembly cell". The "Pass?" footprint has no label at all.             | Contract: the label is the only identification on the floor plan, and the Process view, the tree and 3D all name the same object. Within the same task the presentation contradicts itself: one object is named everywhere except Layout. Runtime: `LayoutView.tsx` paint order is areas with labels (l.273), then connection polylines (l.291), then paths with labels (l.307), then footprints (l.343). SVG paints later elements on top. Footprint text is gated by `w > 40` (l.380), and the router footprint is narrower than that. | Move all text into one label layer painted after the footprints. For footprints with `w <= 40`, draw the name centred below the rectangle instead of omitting it.                                                       | Layout tab                                    | High       |
| 4   | Command palette disabled reasons are set in mono, even though they are sentences ("No changes since r14", "Nothing to undo").                                                                                                            | Contract: DESIGN.md "Mono only for values, IDs, timestamps". Runtime: `apps/web/src/workspace/CommandPalette.tsx:174-177` renders `e.disabledReason ?? e.hint` in one `font-mono text-11` span. `hint` is `"Service · proc_cutting"` (an ID, so mono is correct). `disabledReason` comes from `en.json` prose keys (`save.cleanReason`, `run.notRunningReason`, …). Seen rendered.                                                                                                                                                       | Render `disabledReason` in the sans face (`text-11 text-faint`). Keep `font-mono` only for `hint`.                                                                                                                      | ⌘K palette                                    | High       |
| 5   | Results does not lead with a big KPI number. The page goes from a title straight to a 13 px table. The run dock does use `Stat` (32 px numerals), so the two KPI surfaces contradict each other.                                         | Contract: DESIGN.md "Results and run panel lead with one big tabular number per KPI, unit set small and muted." Runtime: `ResultsView.tsx` never imports `Stat`. The only kit consumer is `dock/RunCells.tsx`. Results already has a focused-candidate state (`focus`, l.39) and `pairedDifference`.                                                                                                                                                                                                                                     | Add one `Stat` row under the header: one cell per KPI showing the focused candidate's mean, with the unit and the paired Δ vs baseline as `detail`. Drive it from the existing `focus` state, and keep the table below. | Results tab                                   | Medium     |

### Rejected or deferred candidates (did not pass the proof gate)

- **Palette tiles truncate "SelectOut…" and "ResourceP…" at the default 248 px rail** (`LeftRail.tsx:250` `grid-cols-2` with `truncate`). This is real and it hides AnyLogic vocabulary. The fix could be one column, wrapping, or a wider rail, and the evidence does not pick one, so this needs a product decision.
- **Process canvas opens at 55 % zoom, so node text renders at about 6–7 px** (`ProcessCanvas.tsx:257-260`, `fitView` with padding 6 %). Clamping the zoom would make the chain overflow. That trade-off needs product intent.
- **Dock KPI detail "Mean busy share of Ser…" truncates** at a 1512 px viewport. This is minor and the right fix (shorter copy or a wider cell) is ambiguous.
- **Kbd shows "Delete" and "Escape" as words next to ⌘ ⇧ glyphs** (`packages/ui/src/Kbd.tsx` `formatKey`). This is polish with no binding contract.
- **The 3D tab is blank for about 2 s with no loading state.** That is loading behaviour, not presentation, so it is out of scope.
- **Δ text uses `text-busy` and `text-down`** (`ResultsView.tsx:236-237`), and Properties assumption chips map to state tones (`fields.tsx:195-197`). These are the same "state colour used semantically" class as finding 1. The system has no `positive` or `warning` token, so a fix would mean adding new semantic tokens. That is a design decision, recorded here for the owner.

## Improve first

**Finding 1 (scenario series reuse state colours).** It is the only finding where the UI tells the user something false: on the same screen, blue means both "Buffer 16" and "Starved". It sits on the decision surface (Results), and the fix is a one-line token change plus a typed helper.

---

## Plan 1: Scenario series colours never reuse state colours

Written against: unavailable (not a git repo; audited 2026-12-02)

### Evidence chain

- Surface: Results tab (`apps/web/src/workspace/results/ResultsView.tsx`): KPI table scenario dots, replication DotStrips, "WIP over time" chart, "Cycle time distribution" histogram.
- Problem: `SERIES` (l.30) is `["text-muted", "brand", "state-starved", "state-setup"]`. Scenario 3 ("Buffer 16") is drawn in `state-starved` blue. The "Utilization by state" chart on the same page (`utilizationOption`, l.358-363) uses `state-starved` for the Starved state, so the same blue means two different things.
- Design evidence: DESIGN.md Tokens says state colours are "used as small dots/bars only". The isometric reference says "colour reserved for state".
- Owner: `ResultsView.tsx` `SERIES` constant. The tokens are owned by `packages/ui/src/tokens.ts`.
- Scope: four consumers in `ResultsView.tsx` (l.219, 254, 416, 481).
- Uncertainty: whether `text` and `text-faint` are distinct enough from `text-muted` as line colours in the light theme. Validate visually (see Validation).

### Design decision

Scenario identity uses neutral luminance steps plus the single brand accent. State hues stay reserved for state. The baseline stays `text-muted` and the first candidate stays `brand` (unchanged). The second candidate becomes `text` (highest-contrast neutral) and the third becomes `text-faint`.

### Reuse

- Tokens: `text-muted`, `brand`, `text`, `text-faint` (all existing `ColorToken`s in `packages/ui/src/tokens.ts`).
- `cssVar()` from `@unbuilt/ui` for ECharts colours (already used).

### Changes

1. `apps/web/src/workspace/results/ResultsView.tsx`
   - Change: replace l.29-30 with a typed tuple and helper:

     ```ts
     const SERIES = ["text-muted", "brand", "text", "text-faint"] as const satisfies readonly ColorToken[];
     const seriesToken = (i: number): ColorToken => SERIES[i % SERIES.length];
     ```

     Update the comment so it says that state colours are reserved for state.
   - Change: replace every `SERIES[i] ?? "text-muted-foreground"` (l.219, 254) and `SERIES[i] ?? "text-muted"` (l.416, 481) with `seriesToken(i)`. This also removes the fallback to `--text-muted-foreground`, which is not a `ColorToken`.
   - Preserve: the baseline and first-candidate colours, and the state colours in `utilizationOption`.
   - Verify: no `state-` string remains in `SERIES`. `grep -n "SERIES\[" ResultsView.tsx` returns no matches.
2. Root cause guard. `apps/web/scripts/check-ui-discipline.ts` cannot see token intent, so add a unit test next to the Results view instead. Create `apps/web/src/workspace/results/series.test.ts`. If `SERIES` is not exported, export it. The test asserts that no entry starts with `state-`.

### Scope

- Inherit: KPI table dots and strips, WIP chart, histogram.
- Verify: the Utilization-by-state chart is unchanged.
- Exclude: Δ colouring (`text-busy`/`text-down`, l.236-237). It was deferred to a semantic-token decision.

### Validation

- Product: on Results, the "Buffer 16" series is visually distinct from the Starved blue in the state chart legend.
- Interface: dark and light themes, all three series in the WIP chart and histogram, readable at 1280×720.
- System: no new tokens were introduced, and only existing `ColorToken`s are used.
- Repository: `pnpm check`, which should pass.

### Stop conditions

- Stop if `text` and `text-muted` lines cannot be told apart in the light theme. In that case the owner must add dedicated `series-*` tokens to `tokens.ts`. That is a design decision, so do not invent hex values.

### Design documentation

- After acceptance: add a line under DESIGN.md Tokens: "Scenario series: baseline `text-muted`, first candidate `brand`, then `text`, `text-faint`. Never state colours."

---

## Plan 2: Keep all text on the documented type scale (11 px minimum)

Written against: unavailable

### Evidence chain

- Surface: Process canvas router T/F labels, the edge percentage chip, and the Layout view (rulers, corner unit, path labels, block kind labels, scale bar).
- Problem: `packages/ui/src/tokens.ts` `fontSize` has a `10` step that DESIGN.md does not list. `LayoutView.tsx` uses literal SVG `fontSize={9}` and `{10}`.
- Design evidence: DESIGN.md Type says "sizes 11/12/13/15/20/32/56". UI-ARCHITECTURE §3 requires one typed `tokens.ts` and no arbitrary values.
- Owner: `packages/ui/src/tokens.ts` (`fontSize`), which generates `packages/ui/src/styles.css:92-93` (`--text-10`).
- Consumers: `apps/web/src/workspace/process/BlockNode.tsx:70,76`, `apps/web/src/workspace/process/edges.tsx:103`, `apps/web/src/workspace/layout/LayoutView.tsx:334,397,427,442,449,490`.
- Uncertainty: 11 px ruler labels may crowd at low zoom. Check the 5 m label spacing.

### Design decision

The documented scale is the only scale, and 11 px is the floor. SVG text reads its size from the same token map instead of literals.

### Reuse

- `fontSize[11]` from `packages/ui/src/tokens.ts` (export it if it is not already exported) and the `text-11` utility.
- Exemplar: `LayoutView.tsx:285` already uses 11 for area labels.

### Changes

1. `packages/ui/src/tokens.ts`: delete the `10:` entry from `fontSize`. Regenerate with `node packages/ui/scripts/gen-tokens.ts`. If `--text-10` is hand-written in `styles.css`, delete those lines (l.92-93) as well.
2. `BlockNode.tsx:70,76` and `edges.tsx:103`: change `text-10` to `text-11`. Re-check the router T/F label offsets (`top: PORT_Y - 14`, `NODE_H - 24`) so they do not collide with the status dot. Adjust the offsets on the 4 px grid if they do.
3. `LayoutView.tsx`: replace `fontSize={9}` and `fontSize={10}` with `fontSize={fontSize[11].size}` (import `fontSize` from `@unbuilt/ui`). Change `text-10` at l.490 to `text-11`.
4. Root-cause guard, in `apps/web/scripts/check-ui-discipline.ts`: add a rule `svg-font-literal` with regex `/\bfontSize=\{\s*\d+\s*\}/g`, which fails on numeric SVG font sizes. Add a rule `off-scale-text` with regex `/\btext-(?:10|14|16|18)\b/g`, which fails on Tailwind text sizes outside the documented scale. In `packages/ui/test`, add a test that asserts `Object.keys(fontSize)` equals `["11","12","13","15","20","32","56"]`.

### Scope

- Inherit: all consumers listed above.
- Verify: the Kit gallery `/kit` specimens still render, and the "renders every specimen in both themes" test passes.
- Exclude: ECharts `fontSize: 11/12` in `ResultsView.tsx`, which is already on scale.

### Validation

- Product: Layout rulers, path labels and router T/F labels are legible at the default zoom.
- Interface: Process at 55 % and 100 %, Layout at the default and the minimum px/m, both themes.
- Repository: `pnpm check`, which should pass, with `grep -rn "text-10\|fontSize={[0-9]" apps/web/src` returning no matches.

### Stop conditions

- Stop if removing `10` breaks a shadcn component in `packages/ui/src/components/`. Report the component instead of re-adding the step.

### Design documentation

- None. DESIGN.md already states the scale.

---

## Plan 3: Layout labels are never occluded or missing

Written against: unavailable

### Evidence chain

- Surface: Layout tab (`apps/web/src/workspace/layout/LayoutView.tsx`).
- Problem (rendered at 17 px/m, default fit): the path label "Conveyor 1 · 9.5 m" is cut off by the Cutting footprint. Dotted connection lines cross the "Assembly cell" area label. The "Pass?" router footprint is an empty square.
- Cause: the SVG paint order is area rect plus label (l.273-289), then connection polylines (l.291-305), then path polylines plus labels (l.307-341), then footprints plus labels (l.343-412). Footprint labels render only when `w > 40` (l.380).
- Design evidence: every other view (Process node, Projects tree, Properties header) names the object, so the Layout view contradicts the same task. DESIGN.md "Space" in the AnyLogic section describes a 2D layout of the same model.
- Owner: `LayoutView.tsx`.
- Uncertainty: label collisions with each other at very low zoom. This plan covers occlusion by geometry, not label-to-label collision avoidance.

### Design decision

Geometry first, text last. Every text element moves into a single `<g>` label layer painted after the footprints and before the entity layer (`entitiesRef`). A footprint too narrow for an inline name gets its name centred below the rectangle, so no object is left anonymous.

### Reuse

- The existing label styles: `fill="var(--text-faint)"` and `var(--text-muted)`, the font sizes from Plan 2 (or the current values if Plan 2 has not landed), and `className="font-mono"` for path labels (they contain values).
- To keep labels legible over lines, give the text `paintOrder="stroke"`, `stroke="var(--surface-1)"`, `strokeWidth={3}` and `strokeLinejoin="round"`. That is the existing surface token, not a new colour.

### Changes

1. `LayoutView.tsx`
   - Change: split each of the area, path and footprint blocks into geometry (left where it is) and text (moved). Add `<g className="pointer-events-none">` after the footprints `map` and before the `entitiesRef` group, containing (a) the area names, (b) the path names with lengths, and (c) the footprint names and kind labels, using the same coordinate formulas as today.
   - Change: in the footprint label pass, when `w <= 40` render `{b.name}` at `x={x + w/2}`, `y={y + h + 12}`, `textAnchor="middle"`, with the same size and fill as the inline name. Omit the kind label in that case.
   - Preserve: `data-object` and `cursor-move` stay on the footprint `<g>`, which keeps hit-testing and dragging working. The label layer must be `pointer-events-none`.
   - Verify: "Conveyor 1 · 9.5 m" reads in full, "Assembly cell" has no line across it, and "Pass?" shows its name.

### Scope

- Inherit: all areas, paths and footprints.
- Verify: dragging a footprint still works, label positions follow during the drag, and selection outlines (`var(--brand)`) are unaffected.
- Exclude: the edge rulers (l.416+), which are already pinned outside the floor.

### Validation

- Product: a user can identify every block on the floor plan without hovering.
- Interface: default fit, zoomed in and zoomed out (minimum px/m), dark and light, while a run is animating entities.
- Repository: `pnpm check`, which should pass. If `apps/web/e2e/scenarios` has a Layout drag scenario, run it with Playwright.

### Stop conditions

- Stop if moving the labels breaks the `endGesture` drag path (l.~190). Report it instead of reworking drag handling.

### Design documentation

- None.

---

## Plan 4: Command palette reasons in the UI face, IDs in mono

Written against: unavailable

### Evidence chain

- Surface: the ⌘K palette (`apps/web/src/workspace/CommandPalette.tsx`).
- Problem: l.174-177 render `e.disabledReason ?? e.hint` in one `font-mono` span. Disabled reasons are prose from `en.json` (`save.cleanReason` "No changes since r{revision}", `run.notRunningReason`, …), so they render in JetBrains Mono.
- Design evidence: DESIGN.md says "Mono only for values, IDs, timestamps" and mono is for "values, IDs, sim clock, logs".
- Owner: `CommandPalette.tsx`.
- Uncertainty: none.

### Design decision

Prose uses the UI face. Object hints (`"Service · proc_cutting"`, l.99) stay mono because they carry an ID.

### Reuse

- Classes `text-11 text-faint truncate` (already used), and `font-mono` only for the hint.

### Changes

1. `CommandPalette.tsx` l.174-177: render two branches. If `e.disabledReason`, use `<span className="truncate text-11 text-faint">`. Otherwise, if `e.hint`, use `<span className="truncate font-mono text-11 text-faint">`.
   - Preserve: the fuzzy search over `hint` (l.126) and the disabled styling.
   - Verify: "Nothing to undo" renders in Inter, and an object row such as "Cutting" still shows its `Service · proc_cutting` hint in mono.

### Scope

- Inherit: all disabled command rows.
- Verify: `CommandButton.tsx` tooltips (l.17, 42) already use the default face. No change is needed there.
- Exclude: Kbd glyphs.

### Validation

- Interface: open ⌘K with nothing to undo, in both themes.
- Repository: `pnpm check`, which should pass.

### Stop conditions

- None expected.

### Design documentation

- None.

---

## Plan 5: Results leads with one big number per KPI

Written against: unavailable

### Evidence chain

- Surface: the Results tab header area (`apps/web/src/workspace/results/ResultsView.tsx`, header at l.55-~75, then the "Best observed" callout and the KPI table).
- Problem: there is no large KPI numeral. Every value is `font-mono text-12` in the table. The dock (`dock/RunCells.tsx`) uses the kit `Stat` for the same KPIs.
- Design evidence: DESIGN.md says "Results and run panel lead with one big tabular number per KPI, unit set small and muted."
- Owner: `ResultsView.tsx`. The primitive is `Stat` from `@unbuilt/ui` (`packages/ui/src/Stat.tsx`, `size="md"|"lg"`).
- Uncertainty: which scenario the big number shows. This plan uses the existing `focus` state (l.39), which defaults to the first candidate and is already user-switchable through the SegmentedControl (l.153). If the owner wants the best-observed candidate instead, use `bestObserved(results)` (already computed).

### Design decision

Below the header, a hairline-divided row of `Stat` cells, one per KPI in the same order as the KPI table. Each cell shows `value` = the focused scenario's mean (`estimate(...).mean` formatted with `kpi.decimals`), `unit` = the KPI unit, and `detail` = the paired Δ vs baseline ± half-width (same formatting as the table, `fmtSigned`). This mirrors `RunCells` so the two KPI surfaces read alike.

### Reuse

- `Stat` (`size="md"` so four cells fit within `max-w-6xl`), and `estimate`, `pairedDifference` and `fmtSigned` from `lib/stats.ts` and `lib/format.ts`.
- Exemplar: `apps/web/src/workspace/dock/RunCells.tsx` (`Cell` with `edge-r`, `px-4 py-3`).
- Strings: KPI labels and units already exist in the KPI definitions used by the table. Add any new string (for example, the "vs baseline" detail template) to `apps/web/src/locales/en.json` in sorted order and regenerate `en.gen.ts`, as UI-ARCHITECTURE §4 requires.

### Changes

1. `ResultsView.tsx`
   - Change: after `</header>` and before the best-observed callout, insert `<div className="grid grid-cols-4 rounded-panel edge-strong">` containing one `Stat` per KPI for the `focused` scenario. When `focused` is the baseline, `detail` = `t("results.reference")`.
   - Change: move the focus SegmentedControl (currently at l.153, inside the utilization card) so that it also controls the new row. Either lift it into the header, or leave it where it is and label the row with the focused scenario's name in the Stat label. Pick the first option if it fits without wrapping at 1280 px.
   - Preserve: the KPI table, the best-observed wording ("not a proven optimum", which PRD §5 requires), and the charts.
   - Verify: four 20 px numerals with small muted units appear above the table, and switching focus updates them.

### Scope

- Inherit: Results tab only.
- Verify: the Utilization-by-state chart still follows `focus`.
- Exclude: dock RunCells.

### Validation

- Product: the top of Results answers "how does the focused candidate perform" at a glance, with the uncertainty shown.
- Interface: 1280×720 and 1512×768, dark and light, focus switched across all three scenarios.
- System: uses kit `Stat`, with no new primitive.
- Repository: `pnpm check`, which should pass (typed `t()` keys).

### Stop conditions

- Stop if the product owner wants the hero to show the best-observed candidate or the baseline rather than the focused one. Confirm before building.

### Design documentation

- None. DESIGN.md already states the decision.
