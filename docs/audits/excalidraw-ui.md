# Excalidraw UI study: surfaces, selection and the empty canvas

Read-only study of Excalidraw (MIT) for the visual and interaction layer of Process, Layout and 3D. It continues docs/EXEMPLARS.md §2, which already covers the action registry, the hint line, zoom as commands, context menus from commands, palette keywords, the shortcut dialog, the selection-only island, zen mode, delta history and form factor. None of those are repeated here.

Clean-room: values and behaviour only, no code. Excalidraw paths are relative to `packages/excalidraw/` unless they start with `packages/`. Torvel paths are relative to the repo root. Precedence for every recommendation: AnyLogic placement first, Graphite identity (DESIGN.md, UI-ARCHITECTURE §10) second, Excalidraw third.

## 1. The Island and our floatingSurface

**Excalidraw.** `components/Island.scss:2-13`: opaque `--island-bg-color` (`#ffffff` light, `#232329` dark, `css/theme.scss:24,203`), radius `--border-radius-lg` 8px (`theme.scss:149`), padding `--padding × 0.25rem` (default 0), no backdrop blur. Shadow `--shadow-island` (`theme.scss:36-37`): `0 0 1px rgba(0,0,0,.17), 0 0 3px rgba(0,0,0,.08), 0 7px 14px rgba(0,0,0,.05)`. It is not redefined for dark, so in dark the island stands out by fill alone. Controls that sit straight on the canvas (`css/variables.module.scss:239-251`, `filledButtonOnCanvas`) use a 1px ring in `--color-surface-lowest` plus a `--color-surface-low` fill. Zen mode strips island and toolbar backgrounds and shadows (`css/styles.scss:983-987`, `Island.scss:11-13`). The editor keeps a 1rem gutter on every side (`--editor-container-padding`, `theme.scss:50`; 0.75rem on phones) and a 1rem gap between regions (3rem at ≥1536px, `styles.scss:567-588`).

**Torvel.** `packages/ui/src/floating.ts:7-8`: `bg-background/92`, 14px backdrop blur, a 1px 6% ring, `0 8px 22px -10px` drop (light), and in dark a `.55` drop, a 1px inset top highlight and a 1px 6% white ring. Pills are `rounded-full`, cards `rounded-xl` (`floating.ts:27-30`). The shadow is an arbitrary Tailwind value. `packages/ui/src/tokens.ts:180` says floating chrome uses `shadow-float`, and `packages/ui/src/styles.css:119` defines `--shadow-float: var(--popover-shadow)`, but `floatingSurface` uses neither. The docs and the code disagree, and the tokens test does not cover the floating shadow.

**Recommendation: keep ours, fix the drift.** Pascal's frosted surface is part of the Graphite identity, and its dark-mode rim is better than Excalidraw's island, which has no dark shadow. Adopt one thing from Excalidraw: put the floating shadow in the token system. Add `float` to `ShadowSet` (`tokens.ts:176-205`) with the current values, generate `--shadow-float` from it, use `shadow-float` in `floatingSurface`, and add a test that fails on `shadow-[` in `apps/` and `packages/ui/src` outside `tokens.ts`. That removes the whole class of hand-tuned shadows. Watch one cost Excalidraw avoids by staying opaque: `backdrop-filter` over a WebGL canvas that redraws every frame re-blurs every frame. If the 3D frame budget suffers while a run animates, drop the blur only in that state (frame driver, UI-ARCHITECTURE §10), not the surface.

## 2. Main toolbar: tool buttons, badges, lock and folding

**Excalidraw.** Tool buttons are `--lg-button-size` 2.25rem (36px) with 1rem icons (`theme.scss:46-49`, `components/ToolIcon.scss:175-193`), 2.375rem/1.25rem above 1920px. Radius 8px. States (`variables.module.scss:34-105`): hover `--button-hover-bg` (`--color-surface-high`: `#f1f0ff` / `#2e2d39`); pressed adds a 1px `--color-brand-active` border; checked fills `--color-surface-primary-container` (`#e0dfff` / `#403e6a`) and tints the icon and badge with `--color-on-primary-container`; disabled greys the icon. The number badge is 10px text at `bottom: 2px; right: 3px` in `--keybinding-color` (`ToolIcon.scss:155-163`), hidden in compact and zen (`components/Toolbar.scss:4-16`). The lock toggle (Q, `components/LockButton.tsx:19-23`) keeps the tool armed after drawing. When the toolbar runs out of room, tools fold into a "More" dropdown in a fixed order, and selection and hand never fold (`components/toolButtons.ts`, `TOOLBAR_FOLD_ORDER`; measured by `hooks/useToolbarFolding.ts`). A tool can also be dragged out of the toolbar to drop a default-sized element where the pointer is released, with a live preview (`components/App.toolDrag.ts`, `DRAGGABLE_TOOLS`).

**Torvel.** There is no floating tool bar. The AnyLogic Palette in the left rail is the tool source (`apps/web/src/workspace/LeftRail.tsx:257-330`). The toolbar already folds by a declared order (`apps/web/src/workspace/toolbar-layout.ts:13-19`). The active dock item uses `floatingActive` (`floating.ts:11`), a monochrome raised fill, while DESIGN.md "Identity" says accent marks the active tool.

**Recommendation.** Skip the top-centre tool bar and the number badges: AnyLogic has neither, and the Palette stays on the left. Folding is already equal. **Adapt the lock** as "keep placing": double-clicking a Palette tile arms repeated placement, and Esc or right-click ends it. (AnyLogic's space markup palette has a similar drawing mode on double-click.) The interaction union already has `placing` (`apps/web/src/workspace/canvas/interaction-state.ts:15`), so `place-end` would return to `placing` instead of idle while armed. **Adopt drag-out preview** for Process (see §9). For the active dock item, pick one rule and write it down: either `floatingActive` gets `accent-soft` with `accent-ink`, as Excalidraw tints its checked tool, or DESIGN.md says active dock toggles stay monochrome.

## 3. Contextual properties

**Excalidraw.** The styles island appears when something is selected, and also while a drawing tool is armed, so you can set the style of the next shape before drawing it (`packages/element/src/showSelectedShapeActions.ts:6-29`). It is hidden in view mode and for selection, lasso, eraser, hand and laser. Layout (`css/styles.scss:176-235`, `:783-805`): a column with 0.5rem row gap, 12px control labels, 32px option buttons, 8px gaps between buttons, `width: fit-content`, at most 12.5rem wide, scrolling within its region. On tablets it collapses to a 48px column of icon buttons, each opening a popover with one section (`components/Actions.scss:254-300`, `stylesPanelMode: "compact"`).

**Torvel.** Properties is the right-hand panel. It shows when there is a selection or when the user expanded it (`apps/web/src/workspace/commands.tsx:358-360`). With no selection it shows the model summary (`apps/web/src/workspace/properties/PropertiesPanel.tsx:64-70`). This matches density item 2.

**Recommendation.** Keep the right-hand panel (AnyLogic). Skip "properties for the next element": blocks have per-kind defaults in the model, not a style that carries from one block to the next, so an armed Palette tile has nothing to show. Skip the compact icon column; the Properties forms are sectioned text fields, which do not reduce to icons. One behaviour to adopt: Excalidraw never shows the island in view mode. Our equivalent is a run in progress. While a run plays, Properties should lead with the live strip and outputs (`PropertiesPanel.tsx:83-103`) and show the edit form below it, not the other way round.

## 4. Colour picker and swatches

**Excalidraw.** Quick picks are a strip of 5 swatches, 1.875rem (30px) each with 6px radius (`components/ColorPicker/ColorPicker.scss:140-145`). The full picker is a 5-column grid of 30px swatches with a 4px gap (`:266-268`). Keyboard (`ColorPicker/keyboardNavHandlers.ts:18-45`, `colorPickerUtils.ts:38-41`): arrows move through the grid and wrap at the row ends, `q w e r t / a s d f g / z x c v b` pick a colour by position, Shift+1–5 picks a shade. Focus is a 2px `--focus-highlight-color` ring (`:272-273`). Custom picks can be reordered by drag (`ColorPicker/TopPicks.tsx`, `TopPicksDnD/`).

**Torvel.** No user colours. Colour encodes data only (UI-ARCHITECTURE §10.1-10.2) and is chosen with "Colour by" (`apps/web/src/workspace/colour-by/`).

**Recommendation.** Skip the picker. Adopt the keyboard pattern for the Palette grid: arrow keys move across tiles with wrap, Home and End jump to the ends of the group, and Enter inserts. Today the tiles are reachable only by Tab (`LeftRail.tsx:291-326`).

## 5. Stroke and opacity sliders

**Excalidraw.** `components/Range.scss`: a 4px track with 2px radius, filled to the value with `--color-slider-track` via a gradient driven by `--range-progress`; a 16px round thumb; the value in a 12px bubble that rides under the thumb, hidden at the minimum, where a fixed min label shows instead (`Range.tsx:54-55`). Default step 10.

**Torvel.** No sliders today. Speed is a menu, and the split ratio is a drag handle.

**Recommendation.** Skip for now. If a slider arrives (scene exposure, a Colour by threshold), use these values with our tokens: `accent` fill, `raised` track, value in mono `tnum` under the thumb.

## 6. Stats panel and scrubbable numbers

**Excalidraw.** `components/Stats/Stats.scss:1-80`: a 204px island with 12px text, rows in a two-column grid with a 4px gap and right-aligned values, collapsible sections (General: element count and canvas size; Element: x, y, width, height, angle, font size). Each numeric label is a scrub handle (`Stats/DragInput.tsx:236-330`). Dragging horizontally changes the value by whole steps of `sensitivity` px, Shift snaps to `STEP_SIZE` (10 for position and size, 15° for angle: `Stats/utils.ts:48-49`, `Stats/Angle.tsx:29`), the resize cursor is forced on `body` during the drag, and the whole drag commits as one history entry on pointer-up (`captureUpdate: IMMEDIATELY` at release).

**Torvel.** `NumberInput` (`packages/ui/src/Input.tsx:102-143`) steps with ↑/↓ and ×10 with Shift, and commits on Enter or blur. It is used for footprint position and size in `SpaceSection` (`PropertiesPanel.tsx:195-225`), for capacity-style fields (`properties/fields.tsx:129`, `:167`) and in `properties/controls.tsx:72`, `:180`.

**Recommendation: adopt scrubbing** for plain numeric fields only: capacity, counts, footprint x, y, w, d and rotation. Drag the field label horizontally, one step per 4px, Shift for the ×10 step (90° for rotation), `cursor: ew-resize` on the document while dragging, and one undo step through the existing `beginGesture`/`endGesture` pair that block moves already use (`apps/web/src/workspace/process/ProcessCanvas.tsx:247-248`). Not for distribution expressions, which stay text (DESIGN.md, AnyLogic). The model summary already plays the role of "General".

## 7. Library sidebar

**Excalidraw.** `components/LibraryUnit.scss:4-28`: 55px square units with 8px radius, 4 per row with a 1rem gap (`LibraryMenuItems.scss:67-68`); hover fills `--color-surface-mid`, selected or pressed fills `--color-surface-high`; a checkbox appears on hover for multi-select (`LibraryUnit.tsx:124-130`). Click inserts at the viewport centre; drag carries a MIME list of item ids (`LibraryMenuItems.tsx:222`). Search is focused as soon as the sidebar opens (`LibraryMenuItems.tsx:259-265`), matches accent-folded names (`:106-117`), and an empty result shows "No results" with a "Clear search" button (`:369-378`). Previews pass through the dark filter (`LibraryUnit.scss:60`, `:88`). Units load as skeletons with a short shimmer.

**Torvel.** The Palette (`LeftRail.tsx:257-330`) has two columns of tiles at the default rail width, a search box matching label and description, a "no match" line, click to insert through `insertBlock` (`apps/web/src/workspace/insert.ts:11-19`) and drag with `DRAG_MIME` (`LeftRail.tsx:255`, `:307-310`).

**Recommendation: adapt.** Keep the labelled tiles (AnyLogic users read names, not thumbnails). Add: Esc in the search box clears it, a "Clear search" button in the no-match state, accent folding in the match, and arrow navigation (§4). Skip the multi-select checkbox, since nobody inserts five blocks at once.

## 8. Empty canvas: what a calm tool shows for an empty model

**Excalidraw.** The welcome screen renders only when the scene has never held an element (deleted ones count, so it does not come back after you clear the canvas), nothing is loading, the selection tool is active and zen mode is off (`components/App.tsx:2438-2445`). It has a centre block with the logo, one heading and two or three menu items with their shortcuts on the right (`welcome-screen/WelcomeScreen.Center.tsx:82-140`, items 300–400px wide, 14px, `WelcomeScreen.scss:165-205`), plus three hand-drawn hints with arrows at the real menu, toolbar and help button (`WelcomeScreen.tsx:1-20`). The hints are decor: `pointer-events: none`, `--color-gray-40` (gray-60 in dark), hidden below 780px height and the side hints hidden below 1024px width (`WelcomeScreen.scss:9-43`). The centre items are the only clickable part.

**Torvel.** `EmptyCanvas` (`ProcessCanvas.tsx:547-557`) is a centred, non-interactive icon, title "Start with a Source" and one sentence about dragging from the Palette (`apps/web/src/locales/en.json:73-74`). It shows whenever `doc.order` is empty (`ProcessCanvas.tsx:296`), including after the user deletes everything. Layout and 3D have no empty state.

**Recommendation: adapt.** Skip the hand-drawn look. The calm equivalent is a short, actionable start card plus one quiet pointer:

- Centre card, no surface (text on the dot grid, like Excalidraw): title "Start with a Source"; three rows with shortcuts on the right in `Kbd`: "Add a Source" (runs `insertBlock` with `source`), "Open a sample model" (the two samples), "Search commands ⌘K". Only these rows take pointer events.
- One hairline pointer in `text-faint`, from the card's left edge to the Palette's Source tile. Hide it below 780px height or when the Palette is collapsed, and point at the Palette toggle instead.
- Show the card only while the document has never had a block in this session. After the user deletes the last block, fall back to the current one-line hint. This is Excalidraw's "deleted elements count" rule, so the card never nags.
- Layout and 3D, when the model has no blocks: one line, "Layout shows the blocks of your flowchart", with a "Go to Process" button. With blocks but no footprints, show "Drag blocks from the Palette onto the floor", since `placeAt` already handles that drop (`apps/web/src/workspace/layout/LayoutView.tsx:328-355`).

## 9. Canvas interaction while dragging, and how much chrome shows

**Excalidraw.** Chrome never hides during a drag. It only stops taking pointer events (`--ui-pointerEvents`, `components/App.tsx:2320-2373`), and only where pointer capture is missing. Zen mode fades the chrome in place over 250ms (`packages/common/src/constants.ts:512`, `components/LayerUI.scss:19-38`). Transitions are switched on only while zen is toggling (`data-zen-mode-transition`, `css/styles.scss:1038-1051`), so hover feedback everywhere else stays instant. In zen the zoom ± buttons fade, and the zoom % slides into their place and stays (`styles.scss:1009-1036`). Chrome sits in the corners and leaves the centre of the canvas empty.

**Torvel.** Layout and 3D drive overlays from `overlayPolicy` (`apps/web/src/workspace/canvas/overlay-policy.ts:42-92`), which fades or hides labels, the popover and handles while moving, placing, box-selecting and camera-dragging. This is already better than Excalidraw. Process does not use it: drags call only `beginGesture`/`endGesture` (`ProcessCanvas.tsx:247-248`), and the dock is shown by plain group hover (`:490-494`), so during a block drag the dock, legend and minimap stay as they are.

**Recommendation.** Route Process through the same `Interaction` union. Map `onNodeDragStart` to `moving`, React Flow's selection start and end to `box-select`, and `onConnectStart`/`onConnectEnd` to a new `connecting` kind. Then the dock, `ColourLegend` and `AutoMinimap` take their visibility from `overlayPolicy`. Adopt the transition-only-while-toggling trick for the Focus command (EXEMPLARS #7).

## 10. Selection box, handles and rotation

**Excalidraw.** Everything is sized in screen pixels by dividing by zoom (`renderer/interactiveScene.ts:921-970`). Selection outline: 1px in the selection colour (`#6965db` light) at a 4px padding (`DEFAULT_TRANSFORM_HANDLE_SPACING × 2`, `packages/common/src/constants.ts:428`), dashed 8/4 for a group or a remote user's selection. Handles (`packages/element/src/transformHandles.ts:48-54`, `:130-240`): 8px with a mouse, 16px with a pen, 28px with touch; 2px corner radius; filled and stroked 1px in the selection colour (`interactiveScene.ts:1329-1366`). Rotation is a circle of the same size, 16px above the top edge (`ROTATION_RESIZE_HANDLE_GAP`). Side handles appear only when the box is wider than 5 × 8px on screen (`transformHandles.ts:216-219`). Multi-selection draws one group box with corner handles only (`OMIT_SIDES_FOR_MULTIPLE_ELEMENTS`) and hides it while rotating.

**Torvel, Process.** The selected block gets `edge-accent`: an inset 1px accent ring plus a 3px `accent-soft` halo (`packages/ui/src/styles.css:229-233`, `apps/web/src/workspace/process/BlockNode.tsx:53`). Ports are 7px squares with 2px radius (`apps/web/src/app.css:38-64`). Both live inside the React Flow viewport transform, so they scale with zoom. At `minZoom` 0.25 (`ProcessCanvas.tsx:279`) the ring is 0.25px and a port is under 2px, which is about invisible and very hard to hit. Box selection is `accent-soft` with a 1px accent border (`app.css:14-15`).

**Torvel, Layout.** A selected footprint gets a 2px accent rect at 2px padding and 3px radius, and a hovered one gets 1px `accent-ink` at 60% (`LayoutView.tsx:410-421`). It is already in screen space. There are no resize or rotation handles. Footprints carry `w`, `d` and `rotation` (`apps/web/src/workspace/canvas/snapping.ts:37-48`).

**Recommendation.**

- **Process, adopt zoom invariance.** Write the viewport zoom to a CSS variable on the canvas wrapper (`--flow-zoom`, from `useViewport`) and size the ring, halo and port handles as `calc(Npx / var(--flow-zoom))`, clamped so they never grow past twice their 1:1 size when zoomed in. No resize handles: blocks are fixed-size cards (`NODE_W` and `NODE_H`), as in AnyLogic.
- **Layout, adopt handles.** Draw 8px corner handles (`surface-1` fill, 1px accent stroke, 2px radius) and side handles only above 40px on screen, plus a rotation knob 16px above the top edge. Rotation snaps to 90°; Alt frees it to 15° steps, the same bypass key as grid snapping (`snapping.ts:4-6`). Resizing writes to the transient store and commits one `model.apply`, like moves (UI-ARCHITECTURE §10). For the outline, use 1.5px at 4px padding so a 2px rect does not crowd the 1px state ring. In multi-selection, draw one group box with corner handles only.

## 11. Snapping and guide lines

**Excalidraw.** `snapping.ts:41-50`: the snap distance is 8px on screen (`8 / zoom`). Snapping looks at the corners, edges and centres of the moving selection against visible elements, plus equal gaps between neighbours. Ctrl/Cmd inverts the current snap mode for the drag (`snapping.ts:162-191`). Guides (`renderer/renderSnaps.ts:8-60`, `:120-175`): 1px lines in `#ff6b6b` (light) or `#ff9090` (dark), with 2px crosses at the matched points. Equal gaps are drawn as a bracket with 8px end ticks and a double tick at the midpoint. Zen draws crosses only.

**Torvel.** Only grid snapping: Layout snaps to 0.5 m by default (Shift cycles the step, Alt bypasses: `snapping.ts:7-34`) with a snapping chip (`apps/web/src/workspace/canvas/overlays.tsx:65-88`). Process uses `snapToGrid` with a 16px grid (`ProcessCanvas.tsx:277-278`) and no bypass.

**Recommendation: adopt alignment guides on both canvases.** Add a pure `alignGuides(moving, others, threshold)` next to `snapPoint` in `apps/web/src/workspace/canvas/snapping.ts`, returning the snapped position and the guide segments, and test it at the module boundary. Match centre and edge lines within 8px on screen. In Process, centre-line matching is what lines a flowchart up into rows, which AnyLogic users do by hand today. Equal-gap guides can come later. Draw guides 1px in `accent` with 2px crosses, not Excalidraw's red: red collides with `state-down`, and violet already means "the edit in progress" (DESIGN.md "Identity"). Give Process the same Alt bypass as Layout. Guides show only in the `moving` state, so `overlayPolicy` needs no new rule.

## 12. Laser pointer and presenting

**Excalidraw.** A red trail (`DEFAULT_LASER_COLOR`, `packages/common/src/constants.ts:40`) with streamline 0.4 that thins over the last 50px of length and fades over 1000ms (`laserTrails.ts:24-42`). It is also how collaborators' pointers are shown.

**Recommendation: skip.** Presenting a model happens in Results and in 3D with "follow agent" (UI-ARCHITECTURE §10). If `apps/web/src/workspace/collab/` gains live cursors, reuse the decay values with the agent scope colour, not red.

## 13. Toasts and the status stack

**Excalidraw.** Toasts sit in a bottom-centre "floating status stack" aligned with the footer controls (`css/styles.scss:753-782`, `:879-888`): 220–360px wide, 8px radius, island fill, 12px centred text, 5s default, `Infinity` to persist (`components/Toast.tsx:12-60`), an optional 4px progress bar for long jobs, and click-through except for the close and action buttons (`Toast.scss`). The same stack holds "Scroll back to content" when the scene is out of view (`components/LayerUI.tsx:708-730`).

**Torvel.** Sonner at bottom-right, 3 visible, 4s (`packages/ui/src/Toast.tsx:17`). Canvas feedback uses it too: a rejected connection (`ProcessCanvas.tsx:268-269`) and Layout's travel-time change (`LayoutView.tsx:315-325`). Bottom-right lands over Properties and the Run dock, far from the edit that caused it.

**Recommendation: adapt.** Keep Sonner for app-level events (save failures, agent transactions). Send canvas-scoped feedback to a click-through status pill in the overlay band at bottom-centre, above the dock (`floatingPill`, 4s, `role="status"`), the same place as the hover pill (`overlays.tsx:46`). Add a "Back to model" pill in that stack when every block is out of view; today only the minimap appears, and only when the diagram overflows (`ProcessCanvas.tsx:352-382`).

## 14. Dialogs, popovers, dropdowns, tooltips and focus

**Excalidraw.** Modal (`components/Modal.scss:43-80`): 12px radius, 1px `--dialog-border-color`, a six-layer soft shadow, backdrop `rgba(12,12,14,.35)` light and `.65` dark fading in over 100ms; the content effectively appears at once (25ms). Dropdown (`components/dropdownMenu/DropdownMenu.scss:44-154`): island fill and shadow, 8px padding, 1px item gap, 2rem items with 6px radius, 14px text, max height bounded by the viewport (`calc(100svh − gutters − 2.25rem)`). Tooltip: black, 6px radius, 8px padding, 13px text (`components/Tooltip.scss:11-21`). Focus: a 1px `--color-brand-hover` box-shadow on buttons and inputs (`css/styles.scss:243-262`), 2px on tool toggles. Radix menu items have the ring disabled, because Radix can't tell hover focus from keyboard focus.

**Torvel.** Dialogs use `elevation-6` or `shadow-popover` (`packages/ui/src/Dialog.tsx:39-41`), menus are `min-w-48` and `min-w-52` (`packages/ui/src/Menu.tsx:59`, `:94`), tooltips are `rounded-md px-2 py-1 text-12` with a 6px offset (`packages/ui/src/Tooltip.tsx:32`), and the focus ring is a global 2px accent outline at 1px offset (`packages/ui/src/styles.css:166-169`), which passes 3:1 (DESIGN.md "Tokens").

**Recommendation: skip.** Ours is equal or better. Our focus ring is stronger than Excalidraw's 1px. Base UI separates highlight from keyboard focus, so we do not need their Radix workaround. One check to make: menus taller than the window should cap at the positioner's available height and scroll, as Excalidraw's dropdown does.

## 15. Dark mode and variable naming

**Excalidraw.** Chrome is themed with tokens under `.theme--dark` (`css/theme.scss:178-278`). User content is not: the canvas and library previews use `filter: invert(93%) hue-rotate(180deg)` (`theme.scss:185`, `LibraryUnit.scss:60`), and `applyDarkModeFilter` repeats the same maths per colour for canvas rendering and export (`packages/common/src/colors.ts:16-122`). Names follow a Material-like scheme (`--color-surface-{lowest,low,mid,high}`, `--color-on-surface`, `--color-primary-*`) plus component hooks with fallbacks, for example `var(--button-bg, var(--island-bg-color))` (`variables.module.scss:107-170`), so a region can restyle the buttons inside it by setting one variable.

**Torvel.** One token source for both themes (`packages/ui/src/tokens.ts`, generated `tokens.css`, contrast and CVD tests in `packages/ui/test/tokens.test.ts`). Scene themes are data records for WebGL (`packages/ui/src/scene-themes.ts`).

**Recommendation: skip both.** Inverting data colours would break the measured state, ramp and series colours. A hue-rotated "blocked" amber is no longer the tested amber. Our naming is generated and tested, and Tailwind variants do the job of Excalidraw's component hooks.

## 16. Loading

**Excalidraw.** `components/LoadingMessage.tsx:12-40` waits `delay` ms before showing anything (250ms for the scene: `LayerUI.tsx:823`), so fast loads never flash a spinner.

**Torvel.** Lazy-tab skeletons pulse at once (`apps/web/src/workspace/skeletons.tsx:10-20`).

**Recommendation: adopt.** Start `Busy` at opacity 0 and reveal it after 250ms with a CSS animation delay (no timer). Under reduced motion it simply appears. In Electron most tabs load in under 250ms, so the skeleton then never shows.

## 17. Mobile and compact layout

**Excalidraw.** A derived `phone | tablet | desktop` and a `compact | full` styles panel (`packages/common/src/editorInterface.ts:1-5`, `:148-223`). Phones get a bottom toolbar, and tablets get the 48px compact properties column. Tool buttons shrink to 1.8rem below 450px and 1.5rem below 380px (`ToolIcon.scss:180-187`).

**Recommendation: skip.** Torvel is a desktop workbench; EXEMPLARS #10 already keeps only the "one derived value" idea.

## Ranked changes

1. **Empty-model start card.** An actionable card (Add a Source, Open a sample, ⌘K, each with its shortcut), one hairline pointer to the Palette, shown only until the document has had a block, plus Layout and 3D empty lines. `apps/web/src/workspace/process/ProcessCanvas.tsx:296`, `:547-557`; `apps/web/src/locales/en.json:73-74`; `apps/web/src/workspace/layout/LayoutView.tsx`; `apps/web/src/workspace/three/ThreeView.tsx`. (§8)
2. **Zoom-invariant selection and ports on Process.** `--flow-zoom` on the wrapper; ring, halo and port sizes divided by zoom. `apps/web/src/app.css:25-64`, `packages/ui/src/styles.css:229-233`, `apps/web/src/workspace/process/BlockNode.tsx:53`. (§10)
3. **Alignment guides with Alt bypass on Process and Layout.** A pure `alignGuides` in `apps/web/src/workspace/canvas/snapping.ts` with boundary tests; 8px screen threshold; 1px accent guides with 2px crosses, rendered in the overlay band only while `moving`. `ProcessCanvas.tsx:277-278`, `LayoutView.tsx:328-355`. (§11)
4. **Process joins the interaction union.** `moving`, `box-select` and a new `connecting` kind, so the dock, legend and minimap follow `overlayPolicy`. `ProcessCanvas.tsx:247-263`, `:474-494`; `apps/web/src/workspace/canvas/interaction-state.ts:9-17`; `overlay-policy.ts:42-92`. (§9)
5. **Layout resize and rotation handles.** 8px corners, side handles above 40px, a rotation knob 16px above with 90° snap and Alt for 15°, one undo step per drag, group box for multi-selection, a 1.5px outline at 4px padding. `LayoutView.tsx:410-421`, `apps/web/src/workspace/canvas/move-gesture.ts`. (§10)
6. **The floating shadow becomes a token.** Add `float` to `ShadowSet`, use `shadow-float` in `floatingSurface`, and fail a test on arbitrary `shadow-[` outside `tokens.ts`. `packages/ui/src/floating.ts:7-8`, `packages/ui/src/tokens.ts:176-205`, `packages/ui/src/styles.css:119`. (§1)
7. **Palette drag ghost on Process, and "keep placing".** A dashed `accent-soft` card snapped to the 16px grid under the pointer during a Palette drag, as Layout already does (`LayoutView.tsx:437-448`); double-clicking a tile arms repeated placement until Esc. `ProcessCanvas.tsx:183-193`, `:229-239`; `apps/web/src/workspace/LeftRail.tsx:303-312`; `interaction-state.ts:72-75`. (§2)
8. **Scrubbable numeric labels.** Label drag, 4px per step, Shift for ×10 (90° for rotation), one undo step per drag. `packages/ui/src/Input.tsx:102-143`; `apps/web/src/workspace/properties/PropertiesPanel.tsx:195-225`; `properties/fields.tsx:129`, `:167`. (§6)
9. **Canvas status stack.** Canvas feedback (rejected connection, travel-time change) as a click-through pill at bottom-centre above the dock, plus a "Back to model" pill when every block is out of view. `ProcessCanvas.tsx:268-269`, `:352-382`; `LayoutView.tsx:315-325`; `apps/web/src/workspace/canvas/overlays.tsx:39-88`. (§13)
10. **Palette search and keyboard.** Esc clears, a "Clear search" button in the no-match state, accent folding, and arrow-key grid navigation with wrap. `LeftRail.tsx:257-330`. (§4, §7)
11. **Delayed skeletons.** Reveal after 250ms with a CSS animation delay. `apps/web/src/workspace/skeletons.tsx:10-20`. (§16)
12. **Active dock item rule.** Either `floatingActive` uses `accent-soft` and `accent-ink`, or DESIGN.md says active dock toggles stay monochrome; then make both say the same. `packages/ui/src/floating.ts:11`, docs/DESIGN.md "Identity". (§2)
