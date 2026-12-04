# UI code architecture (binding)

Patterns adopted from SolidCraft's UI code (Rust/egui CAD familiar to Fusion users), translated to React/TS. Clean-room: we copy structure and discipline, not code, ids or text.

## 1. Everything is a command

- `@torvel/commands` `CommandSpec` carries UI metadata alongside the schema: `id`, `label` (Title Case), `icon` (a kit icon name from `packages/ui/src/icon-paths.ts`), `toolbar?: { group, order }`, `key?` (default shortcut), `enabled(session) → Ok | { reason }`, `undoable`, `scope`, zod `input`/`output`.
- Toolbar, ⌘K palette, context menus, shortcuts, CLI and MCP all read the same registry. A disabled control shows the `reason` as its tooltip and exposes it to assistive tech through `aria-describedby` (`CommandButton.tsx`), never tooltip-only.
- Commands with a `presence` rule (`PRESENCE_COMMANDS`: approvals, agent tokens, widening permissions) need a human-presence proof from the desktop GUI; the registry refuses a rule on an unlisted command and a listed command without one. Failed `write` commands carry `applied: false`: handlers stage their document change and the session applies it only after the command succeeds.
- The GUI publishes what the user sees (`workspace.publish`: view, selection, open panels, scenario, run state) so agents read it with `workspace.get` instead of scraping the window.
- Two entry points in the web app: `run(id, params)` executes with no UI; `start(id)` is the interactive path (may open a dialog/tool whose only job is to build `params` and call `run`).

## 2. Layers (enforced)

- `contracts → engine → model → experiments/commands/persistence → apps/server, cli, mcp`; `packages/ui` and `apps/web` sit on top. Engine/model/contracts/experiments/commands must never import React, R3F, three, Electron, DOM. Enforced by a dependency check script (`pnpm check:layers`) run in `pnpm check`.

## 3a. shadcn first

- `packages/ui` is built on **shadcn/ui** (added with the shadcn CLI, `components.json` in `packages/ui`, Base UI primitives variant where available). Button, Input, Select, Tabs, Tooltip, Popover, Dialog, DropdownMenu, ContextMenu, Command (⌘K), Resizable, ScrollArea, Separator, Badge, Toggle/ToggleGroup, Switch, Slider, Table, Sonner, Sidebar, Collapsible, Card, Form/Label, Kbd, Chart all come from shadcn and are themed through our tokens.
- A component NOT based on shadcn needs a justification entry in `packages/ui/CUSTOM-COMPONENTS.md` (name, why no shadcn component fits, what it's built on). Expected examples: segmented Meter, big-number Stat, StatusDot, flowchart block node (React Flow), floor-grid/3D views, distribution expression field. A check script fails if a component file in `packages/ui/src/components/` is neither a shadcn component (listed in `components.json` registry output) nor listed in `CUSTOM-COMPONENTS.md`.

## 3. Kit discipline (`packages/ui`)

- One typed `tokens.ts` (colours light/dark, space scale, radii, control height, font sizes) → CSS variables → Tailwind theme. No hex colours, no arbitrary `[13px]` values, no raw `<button>/<input>/<select>/<dialog>` outside `packages/ui`. Enforced by lint (Biome GritQL plugin or a small script in `pnpm check`). Exception list starts empty; any entry needs a count and a reason.
- Components take plain props and return the user's choice via callbacks; they never read app stores.
- Every component has a gallery entry (route `/kit` in dev): What / Usage / Do / Don't + live demo + light/dark toggle. A test renders every gallery specimen in both themes.

## 4. Text

- All user-facing strings in `apps/web/src/locales/en.json` (sorted). New strings go in `apps/web/src/locales/pending/<topic>.json`; the typed catalog includes them at once and `pnpm fold:pending` moves them into `en.json` on main, so parallel changes never conflict on the sorted file. An id defined twice fails. `t('id', vars)` typed against the catalog keys and placeholders (TS template-literal types), so a missing id or placeholder fails typecheck. Command labels live at `cmd.<id>`. Sentence case except command labels. Glossary: one term per idea (general DES terms, see DESIGN.md and CLEAN-ROOM.md "Vocabulary").

## 5. Units and expressions

- Fields hold the text the user typed (`"triangular(2, 3, 5) min"`, `"12 s"`); the model stores durations as `{value, unit}` / distributions as typed objects, parsed by one `expressions` module (lives in `@torvel/model` so CLI/MCP share it). The kit calls an injected `Expressions` interface (`parse`, `format`, `complete`); it never parses itself. Label-drag scrubs numeric fields (Shift finer, Alt coarser).

## 6. Panels

- Docking/panel sizes as a pure reducer: `PanelRegistry` (id, zone, min/default/max) + mutations + versioned persisted JSON (unknown panels kept, not dropped). Layout is a user preference, never part of the project file or undo history.

## 7. Properties forms

- Declarative per block kind: fields, defaults, `fromModel(object) → form`, `toCommand(form) → model.apply ops`. A form only builds command params.

## 8. Testability

- Components register a stable `data-handle` (e.g. `palette:service`, `canvas:node:proc_cutting`, `toolbar:run`). E2E scenarios are JSON (`apps/web/e2e/scenarios/*.json`: click/key/drag by handle, call command, expect model/selection) driven by Playwright.
- A scenario that cannot pass yet may carry `"pending": "<why>"`; the runner fails a pending scenario that passes, so the mark is removed with the fix. Regression tests go in the area's existing test file.
- UI changes ship with 1280×720 screenshots of the full flow plus a small-window check.

## 9. Familiarity as data

- Keyboard profiles as JSON keyed by our command ids: `keymaps/torvel.json`, `keymaps/eclipse.json` (Eclipse-style; provenance line: written by us from general conventions, docs/CLEAN-ROOM.md). Reserved keys (Esc, Delete, ⌘Z, ⌘S) cannot be rebound. Canvas mouse presets as a table.

## 10. 3D, Layout and canvas overlays (reference: Pascal editor)

Patterns adopted from pascalorg/editor's code (React + R3F). Pascal renders with WebGPU/TSL; we stay on WebGL and port effects (custom postprocessing passes) — copy structure and values, not code.

- **Floating surface token:** one `floatingSurface` class in `packages/ui` (≈92% background fill, 14px backdrop blur, 1px 6% ring, soft `0 8px 22px -10px` shadow). Every overlay on Process, Layout and 3D canvases uses it. Pills `rounded-full`, 28px round icon buttons, zero-delay tooltips. A bottom-centre dock (always dark-scoped) holds camera/display/layer controls; sim speed stays in the top toolbar (AnyLogic placement).
- **Overlay band:** overlays live in a `pointer-events-none absolute inset-0` layer above an `isolate`d canvas wrapper; only controls re-enable pointer events. drei `<Html>` can never sit above app chrome.
- **Interaction state:** one discriminated union per canvas (`idle | hovering | selecting | box-select | moving | placing | drawing-path | camera-drag`); overlay fading, label visibility and pickability are derived from it (overlay policy), never ad-hoc booleans.
- **Camera (3D):** drei `CameraControls`; left = select, right = orbit, middle/Space+left = pan (grab cursor), wheel dolly-to-cursor; rotate speed 0.6; distance clamped. Perspective ⇄ orthographic. Commands (all registered in the command list, animated): top view (toggle 0°/45°), orbit ±90°, fit scene (bounding sphere × 1.3, min radius), frame selection. Selection shared with Process and Layout by object id.
- **Render loop:** `frameloop="never"` + a frame driver: demand-render when idle, capped rate while a run animates, paused when the tab/canvas is hidden. Pixel ratio capped by quality tier.
- **Look:** scene themes as data records (background, hemisphere, key light with shadows, fill, exposure ≈0.9, ACES) for dark and light; matte clay (Lambert/standard roughness 0.9, albedo ≤0.83) with one tint per role (machine, conveyor/path, floor, area); state colour only on indicator lights and entity tokens. Ink edges (depth/normal screen-space outline, colour from background luminance); SSAO on high tier, FXAA on low.
- **Selection/hover:** outline pass — selected white, drawn through whatever covers it in the violet accent; hover cyan with slow pulse, dimmed toward the backdrop where covered (`three/outline-style.ts`: x-ray is `true` by type, and only the selected and hovered meshes enter the masks, so the cost does not grow with the floor). Hover and click pick with one pure ray/box grid index (`three/pick.ts`, unit-tested without a GPU), so hover shows exactly what a click would select; a hover name pill at bottom-centre.
- **Labels:** machine names as callouts (dot + hairline + name with text halo), not boxed labels; hidden during interactions per overlay policy. Names never collide (`placeScreenLabels` in `canvas/label-policy.ts`): selected and hovered always show, then busy or blocked objects, then the rest, bigger first; a name rises up to three rows on a longer stem, never across another callout's name, stem or dot, or is left out. Hysteresis (a shown name keeps its row and needs less air than a new one) stops flicker while orbiting. A contextual popover near the selection (drei `<Html center>`, distance-scaled 0.5–1×, scale written in `useFrame`, no React re-render) shows live state + quick actions.
- **Grid/floor:** shader grid (1 m / 5 m, fwidth anti-aliased, distance fade, brighter near cursor) shared by Layout (ortho top-down) and 3D.
- **Layout ⇄ 3D:** Layout is the top-down plan of the same scene; optional split view (ratio 0.15–0.85) with synced navigation (target, azimuth, view width). 3D pauses when hidden.
- **Placement/move:** custom drag handles on an overlay layer (no TransformControls look), visible snapping chip (tap Shift cycles step, hold Alt bypasses); live drags write to a transient overrides store and commit one `model.apply` (one undo step) on release.
- **Precision (docs/audits/pascal-gaps.md):** the plan shows clearance dimensions from a resting or moving selection to what it faces (neighbour or floor edge); arrows nudge the selection by the snap step and stop flush against a facing neighbour; R / Shift+R turn it a quarter, a group rigidly about its centre; a snap holds until 1.5× its acquire distance. Each key press is one undo step. A focused list, tree, tab or slider keeps its arrows.
- **Shortcut HUD:** a compact context-aware shortcut card (toggle with `?`), keys highlight while pressed.
- **Agent edits:** when a `revision.changed` from an agent lands, changed objects animate into place (short drop/glide) and briefly glow; optional "follow agent" camera eases to each change.
- **Performance:** instancing/BatchedMesh for machines and entity tokens; release an object to its own mesh while hovered/selected; machines are picked from the grid index in `three/pick.ts`, not by raycasting meshes; no picking during camera drags.

### 10.1 Analysis colour in 3D and Layout (user, 2026-12-03)

Clay is the neutral baseline, not a rule: colour is used whenever it carries analysis. A **"Colour by"** control in the canvas dock (shared by 3D and Layout, persisted per view) picks one encoding at a time, always with a legend in a floating surface:

- **None** — matte clay (presentation/screenshots).
- **State** (default while a run plays) — machines tinted by live state (busy/idle/blocked/starved/down/setup/off-shift), plus the state glyph on the indicator, so colour is never alone.
- **Utilization** — sequential heat ramp on machines (0 → 100 %), from the current run window or a selected Results run.
- **Queue length / WIP** — queues and buffers tinted and heightened (bar/stack height) by current or mean occupancy.
- **Blocked / starved share** — diverging ramp showing where flow is constrained (bottleneck finding).
- **Flow** — paths/conveyors coloured and thickened by throughput; entity tokens coloured by entity type or by age (time in system).
- **Scenario diff** — when comparing runs, machines tinted by paired difference vs baseline (diverging ramp, neutral = no significant difference; non-significant differences stay neutral).

Ramps are perceptually uniform, CVD-safe, and distinct from accent and state colours where they co-occur; tokens + tests live in packages/ui. Values shown on hover/callout with units. Colour mode never changes simulation results.

### 10.2 Colour carries data, everywhere (user, 2026-12-03)

Beyond 3D/Layout, add colour wherever it encodes information; never as decoration. The chrome stays graphite + violet accent.

- **Process flowchart:** the same "Colour by" encodings as §10.1 (one shared module) apply to block cards (left edge bar or fill tint) and connectors (colour/thickness by flow), so the bottleneck is visible in the editor AnyLogic users live in.
- **Results:** heat-coloured comparison cells (diverging, neutral when not significant), state-stacked utilization bars, scenario series colours, histogram/WIP charts with the same ramps.
- **Experiments:** grid-search results as a heatmap over the two swept parameters; infeasible cells hatched.
- **Run dock / KPI cells:** sparkline of each KPI over sim time; small trend colour only when it crosses a configured constraint.
- **Problems / validation:** severity colour + icon (error/warning/info).
- **Agent activity:** scope chips (read/write/run/export) colour-coded. Diff gutters (green +, red −) only for a whole object added or removed; a changed field is one neutral line, "Assembly · Servers 2 → 3", never a pair of red/green bars.
- **Assumptions:** status chips measured/imported/estimated/unknown colour-coded (already), and a "confidence" view tinting model objects by weakest assumption status.

All colour roles are tokens with contrast/CVD tests; legends whenever an encoding is on; numbers available on hover.

### 10.3 Blocks an agent proposal would change

While an agent proposal waits for approval, every canvas marks the blocks it would change, so the user sees the reach of a decision before making it.

- **Which blocks:** `usePendingBlockIds()` in `workspace/agent/pending.ts`, the same selector that counts approvals for the chip, strip, feed and toasts. Canvases never filter activity themselves (a test fails on any other `"proposed"` check).
- **How:** set `data-agent-pending` on the block's outermost element. `app.css` draws it as a dashed amber outline outside the card (`--warning`, offset 2 px), so it reads as pending, sits outside the violet selection ring, and both can show at once. 3D and Layout use the same amber dashed footprint outline.
- **When it goes:** the attribute follows the selector; accepting, rejecting or expiring the proposal removes it on the next activity push. No animation.

## 11. Shared controls

Process, Layout and 3D are three views of one model, so a gesture means the same thing in all three. A control that behaves differently in one canvas is a bug, even when the local idea is better: change it everywhere or not at all.

- **One selection.** `selection` in `state/ui-store.ts` is the only selection. Every canvas reads and writes it; none keeps its own. The GUI publishes it (`workspace.publish`), so an agent sees the same set.
- **One keymap.** Shortcuts are command ids bound in `keymaps/*.json` and resolved by `workspace/keymap.ts`. Delete, Escape, select-all and the camera keys come from there; a canvas never adds its own `keydown` binding for a command that already has one.
- **One wheel mapping.** `workspace/canvas/wheel.ts` decides what a wheel event means: two fingers or a plain wheel pan, a pinch or ⌘/Ctrl + wheel zooms at the pointer. React Flow gets the same mapping as `FLOW_WHEEL`; other canvases call `wheelIntent`. `pnpm check:ui-discipline` fails (`own-wheel`) on a file that listens for wheel events without going through it.
- **One camera bus.** Toolbar, ⌘K and shortcut camera commands (fit, frame selection, zoom step, reset) reach whichever canvas is mounted through `workspace/canvas/camera-bus.ts`.
- **Options live in the tool.** A choice people switch while they work (snap, grid, colour-by) belongs in the canvas dock or the tool's own options. Settings holds what people set once. Do not add a setting to hide a behaviour that is wrong; fix the behaviour.
