# Pascal editor: what is left to adopt

Pascal editor (github.com/pascalorg/editor, MIT) is where Torvel's Graphite identity, canvas overlays and 3D conventions come from (DESIGN.md "Identity: Graphite", UI-ARCHITECTURE §10, `density.md`). This audit reads Pascal again at `main` = [`9c00a41`](https://github.com/pascalorg/editor/tree/9c00a41fc0859899246119ff8c0df43cd59945db) (2026-12-03) and asks what else is worth taking for a factory or warehouse modeller. Pascal was read from source with `gh api`, not run. Torvel was read from `apps/web/src/workspace/{layout,three,process,canvas,properties}` and run on the production-line sample in headless Chrome at 1440×900.

`P:` links are commit-pinned. Value and effort are 1–5; rank is value × (6 − effort), ties broken by value.

## Already adopted

Graphite tokens and the elevation ladder; the frosted floating surface and the overlay band; one interaction union per canvas with Pascal's overlay scope matrix ([P: interaction-scope.md §Overlay policy](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/interaction-scope.md#L108-L126) → `canvas/overlay-policy.ts`); scene pickability off during gestures (the hot-set's job, [P: hot-set.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/lib/interaction/hot-set.ts)); the camera mapping, rotate speed and polar clamp (`three/CameraRig.tsx`, covering the floor-aware controls' main point, [P: floor-aware-camera-controls.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/floor-aware-camera-controls.ts#L28-L40)); demand rendering; ink edges and the outline pass; callout labels; the shader grid; split view with synced navigation; custom drag handles with transient overrides and one undo step per drag ([P: handle-drag-history.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/handles/handle-drag-history.ts)); the snap chip; the shortcut card ([P: contextual-helper-panel.tsx](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/ui/helpers/contextual-helper-panel.tsx)); follow-agent and the agent-edit glow ([P: follow-pascal.tsx](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/follow-pascal.tsx)); calm-by-default density.

## Ranked gaps

| #   | Adoption                                         | V   | E   | Status                                 |
| --- | ------------------------------------------------ | --- | --- | -------------------------------------- |
| 1   | Clearance dimensions on the plan                 | 5   | 2   | **Done**                               |
| 2   | Arrow-key nudge that stops flush                 | 4   | 1   | **Done**                               |
| 3   | Quarter-turn keys, a selection turns rigidly     | 4   | 1   | **Done**                               |
| 4   | Footprint overlap problems for people and agents | 5   | 3   | **Done**                               |
| 5   | Snap hysteresis (acquire 8 px, release 12 px)    | 3   | 1   | **Done**                               |
| 6   | Typeable clearance values                        | 4   | 3   | Next (builds on 1)                     |
| 7   | Multi-selection inspector with mixed values      | 4   | 3   | After the Properties work settles      |
| 8   | Size in the hover pill (quick measure)           | 2   | 1   | **Done**                               |
| 9   | Shortcut card reads the active keymap            | 2   | 1   | Next                                   |
| 10  | Saved camera views                               | 3   | 3   | After the 3D spike merges              |
| 11  | Paste picks up under the pointer                 | 3   | 3   | Later                                  |
| 12  | Typed coordinates while placing                  | 3   | 3   | Later                                  |
| 13  | Alignment guides for 3D moves                    | 3   | 3   | After the 3D spike merges              |
| 14  | Measure tool with saved measurements             | 4   | 4   | Later; needs a key and a format change |
| 15  | Latest-event-wins pointer scheduling on the plan | 2   | 2   | Later                                  |
| 16  | Image snapshot of the plan and scene             | 3   | 4   | After the 3D spike merges              |
| 17  | Walkthrough at eye level                         | 2   | 3   | After the 3D spike merges              |
| 18  | Point and ask through MCP                        | 4   | 5   | Later                                  |

### 1. Clearance dimensions on the plan (done)

- **Pascal:** a selected wall shows its room widths face to face, and placement shows dimension guides to what the object faces ([P: selection-managers.md §Selected-wall dimensions](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/selection-managers.md#L177-L205), [P: placement-dimension-guides.tsx](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/tools/shared/placement-dimension-guides.tsx#L21-L43)).
- **Torvel before:** alignment guides only. Aisle widths and wall clearances, the first thing a plant layout is checked for, had to be read off the rulers.
- **Change:** `canvas/clearances.ts` finds, for each side of the selection (or the moving group), the nearest footprint whose span faces it, else the floor edge. `layout/ClearanceLines.tsx` draws a ticked line and the gap in metres; dashed and fainter to the floor edge, accent while a drag or resize is live, neutral at rest. `LayoutView.tsx` shows them for a moving group, a footprint being resized, or one resting selection.
- **Verify:** `apps/web/test/layout-precision.test.ts` ("clearance dimensions"); screenshots below.

### 2. Arrow-key nudge that stops flush (done)

- **Pascal:** bare arrows nudge a selected wall one step, or less when a parallel wall comes first, so it stops flush; each press is one undo step ([P: wall-nudge.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/lib/wall-nudge.ts#L1-L9), [P: use-keyboard.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/hooks/use-keyboard.ts#L613-L624)).
- **Torvel before:** no keyboard move in Layout; precise placement meant the Space section or a careful drag.
- **Change:** commands `edit.nudgeLeft|Right|Up|Down` (arrows in both keymaps, native Edit menu) in `canvas/footprint-commands.ts`, moving by the current snap step through `nudgedPositions` (`canvas/layout-edits.ts`), which stops at contact with a facing neighbour. Enabled with a placed selection while the plan is on screen. `keymap.ts` gains `commandAt`: a focused tab, tree row, list option or slider now keeps its arrows in every scope, so moving through the Projects tree never nudges equipment (`key-scope.ts` separates activation keys, which plain buttons own, from navigation keys, which only composite widgets own).
- **Verify:** `layout-precision.test.ts` ("nudging"), `timeline-key-scope.test.ts` (arrows stay with a focused tree row).

### 3. Quarter-turn keys (done)

- **Pascal:** R and T turn the selection; a multi-selection turns rigidly about its bounding-box centre in one undo step ([P: use-keyboard.ts rotateGroupSelection](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/hooks/use-keyboard.ts#L80-L118)).
- **Torvel before:** turning only by dragging the rotation knob, one footprint at a time.
- **Change:** `edit.rotateClockwise` (R) and `edit.rotateCounterclockwise` (Shift+R), in Layout and 3D, via `rotatedFootprints` and a new `setFootprints` (one undo step) on the model store. Root cause fixed on the way: `document-ops.moveFootprint` kept a turned footprint on the floor by its unturned size, so a quarter turn near a wall shoved it inwards. `halfExtents` in `data/geometry.ts` is now the one rule, used by `moveFootprint` and `clampToFloor` (`three/framing.ts footprintBounds` still has its own copy; fold it in when the 3D spike merges).
- **Verify:** `layout-precision.test.ts` ("rotating"), `spatial.test.ts` ("keeps a turned footprint on the floor…", "several footprints … in one undo step").

### 4. Footprint overlap problems (done)

- **Pascal:** agent tools check item–item overlap and clearance and suggest clearing moves ([P: layout-clearance.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/core/src/agent-operations/layout-clearance.ts#L1-L10)).
- **Torvel before:** `packages/model/src/validate-model.ts` checked paths but not placements; two machines could sit on one spot silently, and an agent could not learn that from `model.validate`.
- **Change:** a `layout_overlap` warning (new `IssueCode` in `packages/contracts/src/validation.ts`) for each pair of placed objects whose turned floor boxes overlap by more than 1 mm, naming both and the overlap size. A transport link and the objects it connects never count: a conveyor runs into its machines (the warehouse sample's four belts would otherwise all warn). It reaches Problems, the CLI and MCP through the existing validation path. A minimum clearance per object can follow.
- **Verify:** `packages/model/test/validation.test.ts` ("warns when two pieces of equipment overlap…"); `torvel model.validate --sample warehouse` and `--sample production-line` report nothing.

### 5. Snap hysteresis (done)

- **Pascal:** a magnetic lock acquires at 16 px and holds the same anchor until 24 px ([P: measurements.md](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/measurements.md#L109)).
- **Torvel before:** alignment snapped at 8 px and let go at 8 px, so a guide flickered while the pointer hovered at the edge.
- **Change:** `alignGuides` takes the previous frame's `AlignLock` and keeps it until `SNAP_RELEASE` (1.5×) the threshold; `move-gesture.ts` threads it through a drag. The flowchart (`process/flow-align.ts`) can opt in the same way.
- **Verify:** `align-guides.test.ts` ("holds a snap until…").

### 6. Typeable clearance values (next)

- **Pascal:** a dimension value is clickable; typing a size moves the object so the gap becomes that size, in one undo step ([P: selection-managers.md](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/selection-managers.md#L194-L203)).
- **Change:** make the clearance label in `ClearanceLines.tsx` a button that opens a kit `Input` in place; commit through `moveFootprints`. "Leave 3 m for the forklift aisle" becomes one action.
- **Verify:** component test that typing 3 sets the gap to 3 m; screenshot.

### 7. Multi-selection inspector with mixed values (after the Properties work)

- **Pascal:** one field edits every selected node; differing values show as mixed ([P: multi-field-value.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/ui/panels/multi-field-value.ts#L23-L50)).
- **Torvel today:** `MultiSelection` in `properties/PropertiesPanel.tsx` is a list of names. Setting six queues to the same capacity is six edits.
- **Change:** a `reduceField` helper and a multi form for blocks of one kind, committing one `model.apply` with every change.
- **Conflict:** Properties was just reworked ("calmer Properties") and the layout-stability audit is fixing its skeletons. Start after both land.

### 8. Size in the hover pill (done)

- **Pascal:** Smart measure shows a hovered object's key sizes without a tool ([P: measurements.md §Smart inspection](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/measurements.md#L22-L30)).
- **Change:** `HoverPill` (`canvas/overlays.tsx`) adds "w × d m" for anything with a footprint, in Layout and 3D.
- **Verify:** hover screenshots below.

### 9–18 in brief

- **Shortcut card reads the keymap:** `hudRows` in `canvas/overlays.tsx` hard-codes keys ("F", "R", the arrows), so a profile that rebinds them would show the wrong key. Read `KEYMAPS[ui.keymap]` like the shortcuts dialog.
- **Saved camera views** ([P: saved-camera-view.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/saved-camera-view.ts#L1-L15)): named viewpoints for reviews, familiar to AnyLogic users. Touches `three/CameraRig.tsx` and the project format; after the 3D spike.
- **Paste picks up** ([P: use-keyboard.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/hooks/use-keyboard.ts#L555-L558)): pasted equipment follows the pointer until a click places it, instead of landing at an offset.
- **Typed coordinates while placing** ([P: use-placement-typing.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/store/use-placement-typing.ts#L1-L10)): type a distance while dragging.
- **3D alignment guides** ([P: alignment-3d-guide-layer.tsx](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/alignment-3d-guide-layer.tsx)): 3D moves pass no `pxPerMetre`, so they never align. Lives next to `three/Machines.tsx`, which the spike owns.
- **Measure tool** ([P: measurements.md](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/measurements.md#L9-L20)): M arms distance, area and perimeter; measurements persist and follow what they are anchored to. In Torvel M is the minimap in both keymaps and saved measurements need a `layout.measurements` entry in `docs/project-format.md`; start with a transient two-click tape on the plan.
- **Latest-event-wins pointer scheduling** ([P: measurements.md](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/measurements.md#L28)): `LayoutView.onPointerMove` dispatches a hover per raw event; one rAF scheduler would cut renders on large plans.
- **Image snapshot** ([P: snapshot-capture.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/snapshot-capture.ts)): PNG export of the plan or scene for reports; touches the render pipeline the spike changes.
- **Walkthrough** ([P: first-person-controls.tsx](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/first-person-controls.tsx#L16)): eye-level view for presentations; after the spike's motion log and meshes.
- **Point and ask** ([P: point-and-ask.md](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/point-and-ask.md#L5-L15)): with no chat in the editor, the person points at an element and the host's agent gets the pointed context; the answer lands as a pin there. The same boundary as Torvel's bring-your-own-agent rule: "Ask your agent about this" on a selection would publish the ids, live state and question as an MCP resource and an activity item, with the reply pinned to the block. Valuable but large (commands, contracts, agent dock).

## Does not fit

- **Snap modes cycled by Shift, step by Ctrl** ([P: interaction-scope.md §Snapping mode](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/wiki/architecture/interaction-scope.md#L128-L150)): Torvel's gesture keys (Shift cycles the step, Alt frees) are learned and shown in every hint; with one kind of object there is little to gain from grid/lines/off modes.
- **Tab cycles objects under the pointer** ([P: use-keyboard.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/hooks/use-keyboard.ts#L625-L637)): Tab is keyboard navigation in Torvel, and footprints rarely stack. The Objects list already reaches every object.
- **WASD keyboard pan** ([P: custom-camera-controls.tsx](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/custom-camera-controls.tsx#L1150-L1160)): A is Insert, W/S/D are timeline keys, and the arrows now nudge.
- **Level modes, wall cutaway, x-ray, exploded view** ([P: viewer README](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/viewer/README.md#L320-L340)): one floor, no walls. Revisit if the mesh pack brings a building shell (it would then conflict with the spike).
- **Delete confirmation** ([P: delete-confirmation-dialog.tsx](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/delete-confirmation-dialog.tsx)): Pascal needs it for cascading structural deletes; every Torvel delete is one undo step.
- **Auto-save** ([P: use-auto-save.ts](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/hooks/use-auto-save.ts)): Torvel saves numbered revisions that agents and approvals refer to; silent saves would blur them.
- **Sound effects, construction reveal:** an instrument stays quiet; agent edits already glide and glow.
- **Plugin views and the view bar** ([P: view-bar.tsx](https://github.com/pascalorg/editor/blob/9c00a41fc0859899246119ff8c0df43cd59945db/packages/editor/src/components/editor/views/view-bar.tsx)): the workspace tabs keep AnyLogic's fixed set.
- **WebGPU and TSL:** UI-ARCHITECTURE §10 keeps WebGL.

## Evidence

Before and after, 1440×900, dark and light, production-line sample, Cutting selected, then dragged, then three arrow presses and R. Files in the session scratchpad `pascal-gaps/` folder (not committed): `before-{dark,light}-{selected,moving}.png`, `after-{dark,light}-{hover,selected,moving,nudge-rotate}.png`.

Headless Chrome runs no animation frame until pointer input arrives, so after a key press the WebGL layer can trail the SVG overlay; the captures move the pointer after the keys. `PlanCamera` already invalidates the demand-rendered plan on every layout change, so a real window redraws at once.
