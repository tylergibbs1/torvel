# improve-react audit: apps/web + packages/ui

- **Date**: 2026-12-02
- **Commit**: none (the repository has no commits yet, so `git rev-parse HEAD` fails). Every plan quotes the code it changes. **If the quoted code no longer matches, STOP and report the drift. Do not improvise.**
- **Scope**: `apps/web/src` (61 files) and `packages/ui/src`. Binding constraints: `docs/UI-ARCHITECTURE.md`, `docs/PLAN.md`.
- **Evidence**: React Doctor, run read-only (`npx react-doctor@latest --json`). apps/web scored **66** with 14 warnings and packages/ui scored **70** with 14 warnings. Every finding below was re-read at its `file:line`.
- **Stack**: React 19.3, no React Compiler, Vite 8, Zustand 5, @xyflow/react 13, R3F 9 + drei 10, three r187, ECharts 6, TanStack Router, shadcn on Base UI. StrictMode is on. Tests run in Vitest with `environment: "node"` from `apps/web/test/`.

## How the workspace handles live data

`data/source.ts` is the only I/O boundary. `state/run-store.ts` copies every `RunFrame` into Zustand (`frame`). It also writes a throttled copy (`slow`, at most about 8 times a second) and the whole event log (`log`). The canvas and 3D layers already draw entity tokens imperatively (`edges.tsx`, `LayoutView.tsx:111`, `ThreeView.tsx:480`). That was the right call, and it is the reason the app works today.

The coming change: a WebSocket client will replace the mock and stream run snapshots at up to 30 Hz. **Every snapshot will be freshly deserialized JSON**, so no object inside it is ever `===` the matching object in the previous snapshot. Today's mock already behaves that way (`MockSim.frame()` rebuilds `blocks` on every call), so the findings below are live now and will get worse under server load.

Leverage map (how often each part renders while a run is going):

| Surface                                                                                                             | Rate while running                                          | Today                                           |
| ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------- |
| Entity tokens (`edges.tsx`, `LayoutView` entity layer, `ThreeView` `Entities`)                                      | every snapshot (30–60 Hz)                                   | imperative, good                                |
| `BlockNode` × N, `LayoutView` (whole SVG), `ProjectTree`, `BlockProperties` (whole form), `RunCells`, `RunControls` | every `slow` tick (8 Hz)                                    | React re-render, often of the **whole** subtree |
| `ConsoleLog`                                                                                                        | every snapshot that carries new events (≈ every frame)      | 400 rows re-rendered                            |
| R3F `<Canvas>`                                                                                                      | display refresh rate, **even when idle**                    | continuous GPU work                             |
| `Shell` (whole workspace)                                                                                           | every selection, undo, dirty, problems or run-status change | full tree re-render, nothing is memoized        |

## Findings (ordered by leverage)

| #   | Sev    | Category        | Location                                                                                                                                                     | Rule                                                                | Finding                                                                                                                                                                                                                                                                                                                                                | Fix summary                                                                                                                                                                                                                  |
| --- | ------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | HIGH   | Performance     | `state/run-store.ts:31`, `layout/LayoutView.tsx:75`, `LeftRail.tsx:88`, `process/BlockNode.tsx:22`, `properties/PropertiesPanel.tsx:66`                      | Beyond the scan                                                     | Each `slow` snapshot holds brand-new `BlockLive` objects, so every `s.slow?.blocks…` selector returns a new reference 8 times a second. That re-renders the whole floor SVG (grid, rulers, paths), the whole project tree, every flowchart node and the whole properties form, even when nothing visible changed.                                      | Reuse unchanged `BlockLive` objects when a snapshot arrives (a `reconcileFrame` step). Narrow the consumers to leaf components. Add a discipline check so components read live data only through typed hooks. → **Plan 001** |
| 2   | HIGH   | Bugs            | `state/run-store.ts:31-40`                                                                                                                                   | Beyond the scan                                                     | The `slow` throttle has no trailing edge. If a frame arrives within 125 ms of the last `slow` update and then the stream goes quiet (sparse server frames, backpressure, a network stall), readouts stay stale until the next frame arrives, however long that takes.                                                                                  | Add a trailing flush timer, starting with a failing test. → **Plan 002**                                                                                                                                                     |
| 3   | HIGH   | Performance     | `state/run-store.ts:31,41`, `process/edges.tsx:49-78`, `layout/LayoutView.tsx:111-135`                                                                       | Beyond the scan                                                     | Snapshots go into Zustand and are drawn **synchronously inside the source callback**, so drawing is not aligned with animation frames. At 30 Hz on a 60–120 Hz screen, tokens jump in 33 ms steps. Each `FlowEdge` filters **all** entities on every frame (O(edges × entities)). Each frame triggers two store notifications (frame and log).         | Add a frame bus outside React that keeps the last two snapshots, draws from one rAF loop, interpolates token positions and pre-indexes entities by connection. → **Plan 003**                                                |
| 4   | HIGH   | Performance     | `data/source.ts:96-103`, `state/run-store.ts:41`, `dock/ConsoleLog.tsx:10-20,54`                                                                             | Beyond the scan                                                     | The log is copied (`[...sim.log]`, up to 400 entries) and pushed to the store whenever a new event appears, which is nearly every frame. `ConsoleLog` then re-renders all 400 rows and forces a scroll layout. At 30 Hz this is the most expensive React work in the dock.                                                                             | Batch log appends at the `slow` cadence, cap the rendered rows and keep the store append-only so the server can send deltas. → **Plan 004**                                                                                  |
| 5   | HIGH   | Performance     | `three/ThreeView.tsx:37-75`                                                                                                                                  | Beyond the scan                                                     | `<Canvas>` uses the default `frameloop="always"`. It re-renders the scene, a 2048² shadow map and `ContactShadows` at 1024² (which re-bakes **every frame** by default) at display rate, even when paused or idle. That burns GPU and main-thread time that the 30 Hz ingest needs.                                                                    | Use `frameloop="demand"`, call `invalidate()` from the frame bus while running, and give `ContactShadows` `frames={1}`, keyed by layout. → **Plan 005**                                                                      |
| 6   | HIGH   | Bugs            | `results/ResultsView.tsx:27`, `experiments/ExperimentsView.tsx:28`, `dock/AgentFeed.tsx:8`, `Center.tsx:54`, `dock/Dock.tsx:76`; no `ErrorBoundary` anywhere | Beyond the scan                                                     | Data promises are created **once at module import** and are never refetched or invalidated. If one rejects (which it will once these are network calls), the only nearby boundary is a `Suspense`, so the error escapes and unmounts the whole workspace. Results are pinned to whatever was fetched at load, not to the experiment the user just ran. | Add an error boundary per panel, plus a small keyed resource cache with `invalidate`, refreshed when the experiment completes. → **Plan 006**                                                                                |
| 7   | MEDIUM | Bugs            | `properties/PropertiesPanel.tsx:67`; `packages/ui/src/Input.tsx:118`                                                                                         | `react-doctor/no-derived-useState`, `react-doctor/no-event-handler` | The name field copies `block.name` into state once. After a rename from the canvas, an undo or (soon) an MCP agent edit, the field shows the old name, and **focusing then blurring it renames the block back**. `NumberInput` re-syncs its draft through an effect, which costs an extra render per change.                                           | Use a single `useDraft(value)` hook (draft is `string \| null`, displayed value is `draft ?? value`), as `fields.tsx:64` already does. → **Plan 007**                                                                        |
| 8   | MEDIUM | Bugs            | `layout/LayoutView.tsx:155,188,236-241`                                                                                                                      | `react-doctor/pointer-capture-needs-cancel-handler`                 | If the captured pointer is cancelled or loses capture mid-drag, `drag.current` stays set and the model gesture stays open, so the footprint keeps following the mouse with no button held. `drag.current?.kind` is also read during render (line 241), so `cursor-grabbing` almost never appears.                                                      | Route `onPointerCancel` and `onLostPointerCapture` to the same cleanup as pointer-up. Keep pan state in React state. → **Plan 008**                                                                                          |
| 9   | MEDIUM | Performance     | `workspace/Shell.tsx:18-19`, `commands.tsx:74-85`                                                                                                            | Beyond the scan                                                     | `Shell` calls `useCommands()`, which subscribes to selection, run status, undo, redo, dirty, revision, keymap and problems. Any of those changes re-renders **the whole workspace** (Toolbar, LeftRail, Center → ProcessCanvas/LayoutView, Dock, PropertiesPanel), because nothing is memoized and the compiler is off.                                | Move the subscription into leaf components (`<GlobalShortcuts/>`, Toolbar, CommandPalette) so `Shell` only reads layout state. → **Plan 009**                                                                                |
| 10  | LOW    | Bugs            | `results/ResultsView.tsx:47,49`                                                                                                                              | `react-doctor/exhaustive-deps`                                      | `wip` and `histogram` memos capture `name`, which reads `project.scenarios`, but their dependency arrays leave it out. Renaming a scenario leaves stale legend labels until the theme changes.                                                                                                                                                         | Derive a name lookup with `useMemo([project.scenarios])` and add it to both dependency arrays. → **Plan 010**                                                                                                                |
| 11  | LOW    | Bugs            | `three/ThreeView.tsx:265-273`                                                                                                                                | Beyond the scan                                                     | `document.body.style.cursor = "pointer"` is never reset if the hovered `Machine` unmounts (block deleted or tab switched while hovering), so the pointer cursor sticks app-wide.                                                                                                                                                                       | Add an effect cleanup that resets the cursor when `hover` was true. Small enough to fold into Plan 005, step 6.                                                                                                              |
| 12  | LOW    | Maintainability | `layout/LayoutView.tsx:71` (475 lines), `three/ThreeView.tsx:232`                                                                                            | `no-giant-component`, `no-high-complexity-react-function`           | Real, but only worth acting on where it pays for perf. Plan 001 splits LayoutView into static and live layers, which resolves most of it. Splitting `Machine` per kind is optional.                                                                                                                                                                    | Folded into Plan 001                                                                                                                                                                                                         |

### Scanner findings rejected or deferred

- `exhaustive-deps` at `LayoutView.tsx:106,107,135` (`v` "rebuilt every render"): `v` is the `view` state object and keeps its identity whenever the SVG is mounted (the fallback object only exists while `view === null`, and then nothing renders). This is noise. Plan 008 touches these lines anyway.
- `no-derived-useState` at `BlockNode.tsx:195` (`RenameInput`): a transient editor mounted per rename session. Capturing the initial value is intentional. Rejected.
- `rerender-state-only-in-handlers` at `fields.tsx:158` (`CapacityField.last`): on a cold path and harmless. Not worth a plan.
- `only-export-components` (×9): this only affects Fast Refresh fidelity in dev. It is not user-facing. Address it opportunistically.
- `no-array-index-as-key` at `packages/ui/src/Menu.tsx:61,96`: deliberately suppressed for separators. Respected.
- `prefer-tag-over-role` at `packages/ui/src/Meter.tsx:40`: a segmented custom meter, listed in CUSTOM-COMPONENTS. A native `<meter>` cannot render segments. Rejected.
- `jsx-no-constructed-context-values` at `packages/ui/src/components/toggle-group.tsx:47`: vendored shadcn code with three items. Cold. Leave it, so future `shadcn add` diffs stay clean.

### Missed opportunities (additive, not defects)

1. **A synthetic load source and a render-count test.** Add `createLoadSource({ hz: 30, blocks: 60, entities: 500, logPerFrame: 3 })` in `data/mock/` that implements `WorkspaceSource` and emits freshly cloned (`structuredClone`) frames, the same way a WebSocket would. Use it in dev (`?source=load`) for Profiler sessions. Add a Vitest test asserting that `reconcileFrame` keeps identity for unchanged blocks. This turns "is it fast under the server" into a regression test instead of a review comment. Plans 001–004 reference it; it is worth building first.
2. **A wire format that sends deltas.** Plans 001 and 004 make the client tolerate full snapshots. If the server protocol sends `blocks` only when they change and log entries as appended deltas, the reconcile work drops to near zero. Decide this before `apps/server` freezes the protocol.
3. **React Compiler.** Turning on `babel-plugin-react-compiler` through `@vitejs/plugin-react` would remove most of the cascading re-renders in finding 9 and others like it. Zustand selectors and the imperative ref drawing are compatible. Do it after Plans 001 and 009, measure with the Profiler, and keep it only if `pnpm check` and the e2e scenarios stay green.
4. **Source lifecycle.** `run-store.ts:31,41` and `ExperimentsView.tsx:32` subscribe at module import and never unsubscribe. A WebSocket client needs explicit connect, reconnect and resubscribe (and HMR re-imports will stack listeners). Expose `connect()` and `dispose()` on the source and wire it once in `main.tsx`. Plan 006 moves the experiment subscription. The run subscription moves in Plan 003.

### Recommended execution order

| Order | Plan                                        | Depends on              | Status |
| ----- | ------------------------------------------- | ----------------------- | ------ |
| 1     | 002 slow-throttle trailing edge             | —                       | TODO   |
| 2     | 001 reconcile frames + leaf live components | 002 (same file)         | TODO   |
| 3     | 003 frame bus + interpolation               | 001                     | TODO   |
| 4     | 004 log batching + bounded console          | 003 (same ingest file)  | TODO   |
| 5     | 005 R3F demand frameloop                    | 003 (`invalidate` hook) | TODO   |
| 6     | 006 error boundaries + resource cache       | —                       | TODO   |
| 7     | 007 `useDraft`                              | —                       | TODO   |
| 8     | 008 layout pointer cancel                   | —                       | TODO   |
| 9     | 009 Shell subscription split                | —                       | TODO   |
| 10    | 010 ResultsView deps                        | —                       | TODO   |

Plans 006–010 are independent and can run in parallel. Plans 001→005 touch the same ingest files and must run in order.

Shared verification for every plan: `pnpm check` from the repo root (biome, layers, ui-discipline, components, `tsc -b`, vitest) and `npx react-doctor@latest --scope changed` from `apps/web`. Neither the score nor the diagnostic count may go up.

---

# 002 — Give the `slow` run snapshot a trailing edge

- **Status**: TODO
- **Severity**: HIGH
- **Category**: Bugs & correctness
- **Rule**: Beyond the scan
- **Estimated scope**: 1 source file (~20 lines) and 1 new test file

## Problem

`apps/web/src/state/run-store.ts:30-40`, current:

```ts
let lastSlow = 0;
source.subscribeRun((frame) => {
  const now = performance.now();
  const statusChanged = frame?.status !== useRun.getState().slow?.status;
  if (frame === null || statusChanged || frame.status !== "running" || now - lastSlow > 125) {
    lastSlow = now;
    useRun.setState({ frame, slow: frame });
  } else {
    useRun.setState({ frame });
  }
});
```

A frame that arrives less than 125 ms after the last `slow` update only updates `frame`. If no further frame arrives, `slow` (which drives the clock, KPI cells, node metrics, tree and properties readouts) stays one frame behind indefinitely. With the mock's rAF stream this almost never shows. With a WebSocket server that sends frames only on change, or that stalls, the readouts freeze on stale numbers while the canvas tokens show the newer state.

## Target

A leading-and-trailing throttle: publish immediately if 125 ms have passed, otherwise schedule one flush of the latest frame for when the window ends.

```ts
const SLOW_MS = 125;
let lastSlow = 0;
let trailing: ReturnType<typeof setTimeout> | null = null;

function publishSlow() {
  trailing = null;
  lastSlow = performance.now();
  useRun.setState((s) => (s.slow === s.frame ? s : { slow: s.frame }));
}

export function ingestRunFrame(frame: RunFrame | null) {
  const now = performance.now();
  const prev = useRun.getState().slow;
  const urgent = frame === null || frame.status !== prev?.status || frame.status !== "running";
  useRun.setState({ frame });
  if (urgent || now - lastSlow >= SLOW_MS) {
    if (trailing !== null) clearTimeout(trailing);
    publishSlow();
  } else if (trailing === null) {
    trailing = setTimeout(publishSlow, SLOW_MS - (now - lastSlow));
  }
}

source.subscribeRun(ingestRunFrame);
```

(`ingestRunFrame` is exported only so the test can drive it. Keep the `source.subscribeRun` call.)

## Repo conventions to follow

- Tests live in `apps/web/test/*.test.ts` and use `describe`/`it`/`expect` from vitest (exemplar: `apps/web/test/workspace.test.ts:17`).
- Biome forbids `setTimeout` in tests (`biome.json` override). Use `vi.useFakeTimers()` and `vi.advanceTimersByTime()`, which are not the global `setTimeout`.

## Steps

1. Write the failing test first: `apps/web/test/run-store.test.ts`. Use `vi.useFakeTimers({ toFake: ["setTimeout", "performance"] })`. Import `{ ingestRunFrame, useRun }` from `../src/state/run-store.ts` (the import also loads the mock source, which is fine because it does not start a run). Build two running frames `a` and `b` with a helper (`{ status: "running", time, speed: 100, events: 0, blocks: {}, entities: [], kpis: {...zeros, meanCycleTimeMin: null} }`). Call `ingestRunFrame(a)`, advance 50 ms, call `ingestRunFrame(b)`, and assert `useRun.getState().slow === a`. Advance 125 ms and assert `useRun.getState().slow === b`. Run it and confirm it fails on the current code.
2. Replace `run-store.ts:30-40` with the Target code.
3. Run the test again and confirm it passes. Add a second case: a `paused` frame publishes `slow` immediately.

## Boundaries

- Do not change `SLOW_MS` or the `RunState` shape.
- Do not touch consumers.

## Verification

- **Mechanical**: the new test passes, `pnpm check` is green and the React Doctor score does not drop.
- **Behavior check**: in `pnpm dev`, run the model at speed 1×, then pause. The toolbar clock (`data-handle="toolbar:clock"`) matches the final model time and the KPI cells stop on the same numbers.
- **Done when**: the test fails before the change and passes after it.

---

# 001 — Reuse unchanged live objects and render live data in leaf components

- **Status**: TODO
- **Severity**: HIGH
- **Category**: Performance
- **Rule**: Beyond the scan (+ `no-giant-component` at `LayoutView.tsx:71`)
- **Estimated scope**: 1 new module, 5 consumer files, 1 check-script rule and 1 test. Medium size.

## Problem

Every snapshot rebuilds `blocks` (`data/mock/mock-sim.ts:148-176`, and any JSON from a WebSocket). These selectors therefore return a new reference on every `slow` tick (8 Hz):

```ts
// apps/web/src/workspace/layout/LayoutView.tsx:75. Re-renders the ENTIRE floor SVG: grid lines, rulers, paths, footprints
const live = useRun((s) => s.slow?.blocks);
// apps/web/src/workspace/LeftRail.tsx:88. Rebuilds every TreeNode and re-renders the whole Tree
const blocksLive = useRun((s) => s.slow?.blocks);
// apps/web/src/workspace/process/BlockNode.tsx:22. Every node, every tick
const live = useRun((s) => s.slow?.blocks[block.id]);
// apps/web/src/workspace/properties/PropertiesPanel.tsx:66. Re-renders the name input, the full BlockForm and SpaceSection
const live = useRun((s) => s.slow?.blocks[block.id]);
```

LayoutView is the worst case. A 60 × 40 m floor draws about 100 `<line>` grid lines plus rulers, paths and footprints, and all of it is reconciled 8 times a second just to update one 3 px status dot per footprint (`LayoutView.tsx:349,379`).

Root cause: components receive raw wire objects and decide for themselves how to select them, so every new consumer can repeat the mistake.

## Target

**(a) Reuse unchanged objects at ingest.** This is a deep module: callers pass a snapshot and get back one that keeps the previous identity for anything unchanged. New file `apps/web/src/state/reconcile-frame.ts`:

```ts
import type { BlockLive, RunFrame } from "../data/types.ts";

const STATE_KEYS = ["busy", "idle", "blocked", "starved", "down", "setup"] as const;

function sameBlock(a: BlockLive, b: BlockLive): boolean {
  return (
    a.state === b.state &&
    a.contents === b.contents &&
    a.queued === b.queued &&
    a.inUse === b.inUse &&
    a.capacity === b.capacity &&
    a.entered === b.entered &&
    STATE_KEYS.every((k) => a.stateTime[k] === b.stateTime[k])
  );
}

/** Returns `next` with unchanged BlockLive objects (and `blocks` itself) replaced by `prev`'s. */
export function reconcileFrame(prev: RunFrame | null, next: RunFrame | null): RunFrame | null {
  if (!prev || !next) return next;
  let changed = false;
  const blocks: Record<string, BlockLive> = {};
  for (const [id, b] of Object.entries(next.blocks)) {
    const old = prev.blocks[id];
    if (old && sameBlock(old, b)) blocks[id] = old;
    else {
      blocks[id] = b;
      changed = true;
    }
  }
  if (Object.keys(prev.blocks).length !== Object.keys(next.blocks).length) changed = true;
  return { ...next, blocks: changed ? blocks : prev.blocks };
}
```

Apply it in `run-store.ts` where `slow` is published (after Plan 002 that is `publishSlow`): `{ slow: reconcileFrame(s.slow, s.frame) }`.

Note: `stateTime` changes on every tick for any block that is not idle, so busy blocks still get a new object. That is why (b) below is needed too.

**(b) Typed live hooks with field-level selection.** Add to `run-store.ts`:

```ts
import { useStoreWithEqualityFn } from "zustand/traditional";

/** The one way components read per-block live data. `pick` must return a primitive. */
export function useBlockLive<T extends string | number | boolean | null | undefined>(
  id: string,
  pick: (b: BlockLive) => T,
): T | undefined {
  return useRun((s) => {
    const b = s.slow?.blocks[id];
    return b ? pick(b) : undefined;
  });
}
export const useRunActive = () =>
  useRun((s) => s.slow?.status === "running" || s.slow?.status === "paused");
```

(Primitive returns make Zustand's default `Object.is` check correct, so `useStoreWithEqualityFn` is only needed if a caller must return a tuple. Prefer separate `useBlockLive` calls.)

**(c) Leaf components.**

- `LayoutView.tsx`: delete line 75 (`const live = …`). Replace line 379 with `<FootprintStatus id={id} x={x + w - 7} y={y + 7} />`, defined in the same file:

  ```tsx
  function FootprintStatus({ id, x, y }: { id: string; x: number; y: number }) {
    const st = useBlockLive(id, (b) => b.state);
    return st ? <circle cx={x} cy={y} r={3} fill={STATE_VAR[st]} /> : null;
  }
  ```

  Also extract the grid and rulers (lines 244-271 and 416-451) into `const FloorGrid = memo(function FloorGrid({ grid, v, layout, size }) {...})` so pans still redraw it but run ticks do not. Run ticks will no longer re-render the parent at all after this change. The memo is what protects the grid from footprint drags.
- `LeftRail.tsx:88-104`: delete `blocksLive`. In `toNode`, set `meta: <LiveTreeMeta id={b.id} kind={b.kind} />`:

  ```tsx
  function LiveTreeMeta({ id, kind }: { id: string; kind: BlockKind }) {
    const state = useBlockLive(id, (b) => b.state);
    const contents = useBlockLive(id, (b) => b.contents);
    if (state === undefined) return <span>{BLOCK_LABEL[kind]}</span>;
    return (
      <>
        {contents !== undefined && contents > 0 && <span>{contents}</span>}
        <StatusDot state={state} />
      </>
    );
  }
  ```

  Remove `blocksLive` from the `useMemo` dependencies so `nodes` is rebuilt only when the doc, project or scenario changes.
- `BlockNode.tsx:22`: keep the node, but replace the `live` object with primitives. Move `MetricLine` to select its own fields: `MetricLine({ block })` calls `useBlockLive(block.id, b => b.inUse)` and so on for each field it shows. The node itself keeps only `const state = useBlockLive(block.id, b => b.state)` for the border and `StatusDot`.
- `PropertiesPanel.tsx:66,96-110`: delete `live` from `BlockProperties`. Move the `{live && (...)}` strip into `function LiveStrip({ id }: { id: string })`, which uses `useBlockLive` for `state`, `contents` and `entered`. Render `<LiveStrip id={block.id} />` in its place.
- `ProcessCanvas.tsx:78-80`: replace the inline selector with `useRunActive()`.

**(d) Make the mistake impossible to repeat.** In `apps/web/scripts/check-ui-discipline.ts`, add a rule that flags `useRun((s) => s.slow` and `useRun((s) => s.frame` in any file under `src/workspace/`. Exception: `RunCells.tsx`, which legitimately reads the whole KPI frame; give it an explained opt-out using the script's existing opt-out comment mechanism (see the "allows … an explained opt-out" test at `apps/web/test/workspace.test.ts:85`). Add a case to that test.

## Repo conventions to follow

- Nodes and edges use named `memo(function X…)` (exemplar: `process/BlockNode.tsx:20`).
- Every user-visible string goes through `t()`. Do not add literals.
- Keep `data-handle` attributes unchanged. E2E depends on them.

## Steps

1. Write `apps/web/test/reconcile-frame.test.ts` first: (i) two structurally equal frames give `result.blocks === prev.blocks`; (ii) a frame where only block `a` changed keeps `b`'s identity and replaces `a`'s; (iii) a removed block makes `blocks` a new object. Use `structuredClone` to build "server-like" copies.
2. Add `reconcile-frame.ts` and wire it into the `slow` publish.
3. Add `useBlockLive` and `useRunActive`.
4. Convert the five consumers exactly as listed in Target (c).
5. Add the discipline rule and its test.
6. Re-read the diff. No behavior or markup changes beyond the extracted components.

## Boundaries

- Do not change `RunFrame` or `BlockLive` types or `data/source.ts`.
- Do not change the visual output, classes or `data-handle`s.
- Do not memoize anything beyond `FloorGrid` and the leaf components named here.

## Verification

- **Mechanical**: the new tests pass, `pnpm check` is green, the `no-giant-component` diagnostic for LayoutView either clears or its line count drops, and the score is not lower.
- **Behavior check**: run the sample model at 10×. Open the React DevTools Profiler → record 5 s on the **Layout** tab. Before: `LayoutView` commits about 40 times. After: `LayoutView` commits 0 times and only `FootprintStatus` leaves commit, and only when a state changes. With "Highlight updates" on, the grid must not flash. Repeat on the **Process** tab: the metric rows flash, the node frames stay quiet. Select a processor: only `LiveStrip` flashes in the properties panel, not the form.
- **Done when**: the Profiler numbers above hold and the dots, tree badges and node metrics still update during a run.

---

# 003 — A frame bus outside React: rAF-aligned drawing, interpolation and an entity index

- **Status**: TODO
- **Severity**: HIGH
- **Category**: Performance
- **Rule**: Beyond the scan
- **Estimated scope**: 1 new module (~120 lines), 4 consumer files and 1 test

## Problem

```ts
// apps/web/src/process/edges.tsx:49-78 (abridged). Runs synchronously inside source → zustand → subscribe
const frame = useRun.getState().frame;
const mine = frame
  ? frame.entities.filter((e) => e.placement.at === "edge" && e.placement.connection === id)
  : [];
...
return useRun.subscribe((s, prev) => { if (s.frame !== prev.frame) draw(); });
```

```ts
// apps/web/src/workspace/layout/LayoutView.tsx:111-135. Same pattern; rebuilds `conns` Map every frame
const conns = new Map(doc.connections.map((c) => [c.id, c]));
```

1. Drawing happens inside whatever callback delivered the frame. With a WebSocket that is `onmessage`, which is not aligned with paint. Two messages inside one display frame cause two full redraws, and frames that arrive while the tab is hidden still trigger DOM work.
2. Every `FlowEdge` scans every entity on every frame: O(E × N), about 25k checks per frame at 50 edges × 500 entities.
3. With 30 Hz snapshots on a 60–120 Hz display, tokens move in visible 33 ms steps. The 3D `useFrame` (`ThreeView.tsx:480`) is aligned with paint but still shows only the latest snapshot.
4. `frame` sits in a Zustand store, so every snapshot notifies **every** `useRun` subscriber (all BlockNodes, Machines, Toolbar…) just so their selectors can bail out.

## Target

New module `apps/web/src/state/frame-bus.ts`, which owns the high-rate stream. React never subscribes to it.

```ts
import type { EntityLive, RunFrame } from "../data/types.ts";

interface Stamped {
  frame: RunFrame;
  at: number;
}
type Draw = (sample: FrameSample) => void;

export interface FrameSample {
  frame: RunFrame | null;
  /** Entities on each connection, with t interpolated between the last two snapshots. */
  onEdge: ReadonlyMap<string, readonly EntityLive[]>;
  all: readonly EntityLive[];
}

let prev: Stamped | null = null;
let curr: Stamped | null = null;
let raf = 0;
const draws = new Set<Draw>();

export function pushFrame(frame: RunFrame | null) {
  if (frame === null) {
    prev = curr = null;
    schedule();
    return;
  }
  prev = curr;
  curr = { frame, at: performance.now() };
  schedule();
}

/** Register an imperative layer. Called once per animation frame while frames arrive or interpolate. */
export function onDraw(draw: Draw): () => void {
  draws.add(draw);
  draw(sample(performance.now()));
  return () => draws.delete(draw);
}

function schedule() {
  if (raf === 0) raf = requestAnimationFrame(tick);
}

function tick(now: number) {
  raf = 0;
  const s = sample(now);
  for (const d of draws) d(s);
  // keep animating until we've caught up to the latest snapshot
  if (curr && prev && now - curr.at < curr.at - prev.at && curr.frame.status === "running")
    schedule();
}

function sample(now: number): FrameSample {
  /* see Steps 2 */
}
```

`sample()` rules (write them as a pure function `interpolate(prev, curr, alpha)` and export it for tests):

- `alpha = clamp((now - curr.at) / (curr.at - prev.at), 0, 1)`. This adds one snapshot interval of display latency (about 33 ms) in exchange for smooth motion, which is the standard trade.
- For each entity in `curr.frame.entities` with `placement.at === "edge"`: if the same `id` was on the **same connection** in `prev`, use `t = lerp(prevT, currT, alpha)`. Otherwise use `currT` (no interpolation across a block or connection change).
- Build `onEdge` (Map connection → entities) once per sample. Each consumer then does an O(1) lookup.

In `run-store.ts`, call `pushFrame(frame)` inside `ingestRunFrame`, and **stop storing `frame` in Zustand**: remove `frame` from `RunState`. `slow` stays, and the trailing-throttle logic from Plan 002 keeps the latest frame in a module variable instead of `s.frame`.

Consumers:

- `edges.tsx:49-78`: `useEffect(() => onDraw(({ onEdge }) => { const mine = onEdge.get(id) ?? []; …same DOM code… }), [id]);`
- `LayoutView.tsx:111-135`: `useEffect(() => onDraw(({ all }) => {…}), [conns, layout, v])`, with `const conns = useMemo(() => new Map(doc.connections.map(c => [c.id, c])), [doc.connections])` hoisted out of the draw.
- `ThreeView.tsx:480-506`: keep `useFrame`, but read from a `latestSample()` export of the bus instead of `useRun.getState().frame?.entities`. Add `export const latestSample = () => sample(performance.now());`.

Also move `source.subscribeRun(...)` into an exported `connectRunStream(source)` that returns the unsubscribe function, called once from `main.tsx` next to `wireValidation`. This puts the subscription lifecycle in one place for the WebSocket client.

## Repo conventions to follow

- Pure logic stays in `state/` with tests in `apps/web/test/` (exemplar: `state/panels.ts` + `test/workspace.test.ts:17`).
- Keep `EntityLive` and `RunFrame` types unchanged.

## Steps

1. Write `apps/web/test/frame-bus.test.ts` for `interpolate`: same connection lerps; a changed connection snaps to `currT`; `alpha` clamps at 1; an entity new in `curr` uses `currT`; `onEdge` groups by connection.
2. Implement `frame-bus.ts` (`sample` = compute alpha, call `interpolate`, group).
3. Switch `run-store.ts` to `pushFrame` and remove `frame` from the store. Fix every `useRun.getState().frame` reference. `rg "\.frame\b" apps/web/src` must return only frame-bus usages.
4. Convert the three consumers.
5. Add `connectRunStream` and call it from `main.tsx`.

## Boundaries

- Do not change `WorkspaceSource`.
- Do not change token look (radius, colours, stroke).
- No new dependencies.
- If interpolation looks wrong at a block-to-edge transition, ship with snapping (`alpha = 1`) and report it. Do not invent heuristics.

## Verification

- **Mechanical**: tests pass, `pnpm check` is green and the React Doctor score is not lower.
- **Behavior check**: run at 1× on Process and Layout with the load source from missed opportunity 1 at 30 Hz, if it exists. Tokens glide instead of stepping. In the Chrome Performance panel, a 5 s recording shows token DOM writes only inside "Animation Frame Fired" tasks, never inside message or timer tasks. React Profiler: no React commits caused by frames except `slow` consumers at 8 Hz or less.
- **Done when**: the tests pass, there are no React commits at frame rate, and motion is smooth.

---

# 004 — Batch the event log and bound the console render

- **Status**: TODO
- **Severity**: HIGH
- **Category**: Performance
- **Rule**: Beyond the scan
- **Estimated scope**: 3 files

## Problem

```ts
// apps/web/src/data/source.ts:96-103
const newest = sim.log[sim.log.length - 1];
if (newest && newest.seq !== lastLogSeq) {
  lastLogSeq = newest.seq;
  logs.emit([...sim.log]);          // up to 400 entries copied, nearly every frame
}
// apps/web/src/state/run-store.ts:41
source.subscribeLog((log) => useRun.setState({ log }));   // second store notification per frame
// apps/web/src/workspace/dock/ConsoleLog.tsx:15-20,54
const rows = filter === "all" ? log : log.filter((e) => e.level !== "info");
useLayoutEffect(() => { … el.scrollTop = el.scrollHeight; }, [rows]);   // forced layout each update
{rows.map((e) => (<div key={e.seq} …>…</div>))}                           // 400 rows re-rendered
```

With the console tab open during a run, the app re-renders up to 400 rows (each with a `Pressable`) and forces a synchronous layout at frame rate. `LOG_LIMIT = 400` (`mock-sim.ts:62`).

## Target

1. In `run-store.ts`, buffer log updates and publish them on the same cadence as `slow` (125 ms, with a trailing flush). Reuse the throttle helper from Plan 002. Do not write a second one: generalize `publishSlow` to also set `log: pendingLog` when `pendingLog !== null`.
2. Keep `log` append-only with a cap, so a delta-sending server fits without changes:

   ```ts
   const LOG_CAP = 400;
   export function appendLog(prev: readonly LogEntry[], incoming: readonly LogEntry[]): readonly LogEntry[] {
     const lastSeq = prev[prev.length - 1]?.seq ?? -1;
     const fresh = incoming.filter((e) => e.seq > lastSeq);
     if (fresh.length === 0) return prev;
     const next = prev.concat(fresh);
     return next.length > LOG_CAP ? next.slice(next.length - LOG_CAP) : next;
   }
   ```

   The mock still emits full arrays, which `appendLog` handles by filtering on `seq`. A server reset (new run) arrives as `[]`. Treat an empty incoming array as a reset: `if (incoming.length === 0) return [];`.
3. `ConsoleLog.tsx`: extract each row into `const LogRow = memo(function LogRow({ e, name }: { e: LogEntry; name: string | null }) {…})`, passing `name = e.object ? (doc.blocks[e.object]?.name ?? e.object) : null` so unchanged rows skip rendering. Add `[content-visibility:auto] [contain-intrinsic-size:auto_20px]`, or the nearest kit utility if arbitrary values are disallowed (check `pnpm check:ui-discipline`; if it rejects them, add a `.log-row` class in `app.css`), so off-screen rows cost no layout. Memoize `rows` with `useMemo(() => …, [log, filter])`.

## Repo conventions to follow

- `memo(function Name…)` style (exemplar: `process/edges.tsx:22`).
- Keep `role="log"`, `aria-live="off"` and the `data-handle`s.

## Steps

1. Write the test first in `apps/web/test/run-store.test.ts`: `appendLog` dedupes by seq, caps at 400, and resets on `[]`. With fake timers, five log emissions within 100 ms produce one store update.
2. Implement `appendLog` and batched publishing.
3. Refactor `ConsoleLog` as described.

## Boundaries

- Do not change `LogEntry` or `WorkspaceSource.subscribeLog` signatures.
- Keep the stick-to-bottom behavior exactly as it is (`stick` ref).

## Verification

- **Mechanical**: tests pass, `pnpm check` is green and the score is not lower.
- **Behavior check**: open Dock → Console, run at 10× and Profile for 5 s. `ConsoleLog` commits at 8 Hz or less, and each commit renders only the new `LogRow`s. Auto-scroll still sticks to the bottom. Scrolling up stops it. The Warnings filter still works.
- **Done when**: the above holds.

---

# 005 — Stop the 3D canvas rendering continuously

- **Status**: TODO
- **Severity**: HIGH
- **Category**: Performance
- **Rule**: Beyond the scan
- **Estimated scope**: 1 file (~25 lines)

## Problem

```tsx
// apps/web/src/workspace/three/ThreeView.tsx:37-42, 68-75
<Canvas shadows dpr={[1, 2]} gl={{ antialias: true }} onPointerMissed={…}>
…
<ContactShadows position={[0, 0.01, 0]} scale={[…]} opacity={…} blur={2.4} far={6} resolution={1024} />
```

R3F's default `frameloop="always"` renders at display refresh rate forever. Each frame redraws a 2048² directional shadow map (`ThreeView.tsx:105`), and drei's `ContactShadows` (default `frames = Infinity`) re-renders the whole scene from below into a 1024² target and blurs it. This happens while the model is idle or paused, the whole time the 3D tab is open, on a page that must also parse 30 Hz snapshots.

## Target

```tsx
<Canvas frameloop="demand" shadows dpr={[1, 2]} gl={{ antialias: true }} onPointerMissed={…}>
  <RunInvalidator />
  …
  <ContactShadows key={layoutKey} frames={1} … />
```

```tsx
import { useThree } from "@react-three/fiber";
import { onDraw } from "../../state/frame-bus.ts";
import { useEffect } from "react";

/** Requests a render whenever the frame bus draws (only while frames arrive or interpolate). */
function RunInvalidator() {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => onDraw(() => invalidate()), [invalidate]);
  return null;
}
```

- `layoutKey`: `const layoutKey = useMemo(() => JSON.stringify(doc.layout.footprints), [doc.layout.footprints]);`. This re-bakes the contact shadow once whenever machines move. Moving entities lose contact shadows, which is acceptable: they still cast the directional shadow.
- drei `OrbitControls` already calls `invalidate` on change in demand mode, and so do state changes (hover, selection, theme). No other changes are needed for interaction.
- `Entities`' `useFrame` keeps working: it runs on every rendered frame, and frames are now requested by `RunInvalidator`.

## Repo conventions to follow

- Keep `ThreeView` as the only file. Helper components go below `ThreeView` like `Lights` (`ThreeView.tsx:95`).

## Steps

1. Add `frameloop="demand"` to `<Canvas>`.
2. Add `RunInvalidator` and render it as the first child of `<Canvas>`. If Plan 003 is not done yet, subscribe instead with `useRun.subscribe(() => invalidate())` and note it in the report.
3. Add `frames={1}` and `key={layoutKey}` to `ContactShadows`.
4. Use context7 to check the R3F v9 docs (`/pmndrs/react-three-fiber`, "frameloop demand invalidate") and drei `ContactShadows` `frames`, in case either API changed. Stop if it differs.
5. Confirm `Machine` hover still redraws: the hover `Line` and `Html` show and hide when you move across machines.
6. Finding 11: in `Machine`, add `useEffect(() => () => { if (hoverRef.current) document.body.style.cursor = ""; }, [])`, where `hoverRef` mirrors `hover`. Alternatively, reset the cursor unconditionally in cleanup if `hover` is true, using an effect keyed on `hover`: `useEffect(() => { if (!hover) return; return () => { document.body.style.cursor = ""; }; }, [hover]);`. Prefer the second form.

## Boundaries

- Do not change lighting, materials, camera or shadow-map sizes.
- Do not remove ContactShadows.

## Verification

- **Mechanical**: `pnpm check` is green and the React Doctor score is not lower.
- **Behavior check**: open the 3D tab with no run active. Chrome DevTools → Performance → 5 s shows almost no GPU or rAF activity (before: continuous). Start a run: tokens animate. Pause: rendering stops within one frame after interpolation settles. Orbit with the mouse: smooth, with damping still easing out. Hover a machine, then switch tabs: the cursor returns to default.
- **Done when**: there are no idle renders and motion and interaction are unchanged.

---

# 006 — Panel error boundaries and a refreshable resource cache

- **Status**: TODO
- **Severity**: HIGH
- **Category**: Bugs & correctness
- **Rule**: Beyond the scan
- **Estimated scope**: 1 new kit component, 1 new app module, 4 consumers and en.json keys

## Problem

```ts
// apps/web/src/workspace/results/ResultsView.tsx:27
const resultsPromise = source.getExperiment().then((def) => source.getResults(def));
// apps/web/src/workspace/experiments/ExperimentsView.tsx:28
const definitionPromise = source.getExperiment();
// apps/web/src/workspace/dock/AgentFeed.tsx:8
const activityPromise = source.getAgentActivity();
```

- All three are created when the module is first imported and are never recreated. ResultsView will show the results fetched at first open for the rest of the session, even after the user runs a new experiment (`ExperimentsView` → `source.runExperiment`). With the mock the numbers happen to match. Against the server they will not.
- There is no error boundary anywhere (`rg ErrorBoundary apps/web/src packages/ui/src` returns nothing). When the server rejects (network error, 500, token expired), `use()` throws, the `Suspense` in `Center.tsx:54` / `Dock.tsx:76` cannot catch it, and React unmounts the whole root: a blank window.
- `ExperimentsView.tsx:30-35` also subscribes to the source at module import (see missed opportunity 4).

## Target

1. A kit boundary, `packages/ui/src/ErrorBoundary.tsx`, exported from `packages/ui/src/index.ts`. React 19 still needs a class component for this. Keep it tiny and with plain props (kit rule: no store access):

   ```tsx
   import { Component, type ReactNode } from "react";
   export class ErrorBoundary extends Component<
     { fallback: (error: Error, reset: () => void) => ReactNode; children: ReactNode; resetKey?: unknown },
     { error: Error | null }
   > {
     state = { error: null as Error | null };
     static getDerivedStateFromError(error: Error) { return { error }; }
     componentDidUpdate(prev: { resetKey?: unknown }) {
       if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
     }
     reset = () => this.setState({ error: null });
     render() { return this.state.error ? this.props.fallback(this.state.error, this.reset) : this.props.children; }
   }
   ```

   Add an entry to `packages/ui/CUSTOM-COMPONENTS.md` (shadcn has no error boundary) and a `/kit` specimen with What / Usage / Do / Don't, as `UI-ARCHITECTURE.md §3` requires. `test/kit.test.tsx` enforces this.
2. An app-level `PanelError` fallback in `apps/web/src/workspace/PanelError.tsx`. It shows the message, a "Try again" `Button` that calls `reset` and invalidates the resource, and uses `t("panel.errorTitle")` / `t("panel.retry")`. Add both keys to `apps/web/src/locales/en.json` (sorted), then run `apps/web/scripts/gen-messages.ts`.
3. A keyed resource cache, `apps/web/src/data/resource.ts`:

   ```ts
   const cache = new Map<string, Promise<unknown>>();
   const listeners = new Set<() => void>();
   export function resource<T>(key: string, load: () => Promise<T>): Promise<T> {
     let p = cache.get(key) as Promise<T> | undefined;
     if (!p) { p = load(); cache.set(key, p); }
     return p;
   }
   export function invalidate(prefix: string) {
     for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
     for (const l of listeners) l();
   }
   export function subscribeResources(l: () => void) { listeners.add(l); return () => listeners.delete(l); }
   ```

   Consumers read it with `useSyncExternalStore(subscribeResources, () => resource(key, load))`, which returns a stable promise until it is invalidated, and then `use(promise)`.
4. Wire it up:
   - `ResultsView`: `resource("results", () => source.getExperiment().then(source.getResults))`.
   - `ExperimentsView`: `resource("experiment", source.getExperiment)`. Move the progress subscription out of module scope into a `connectExperimentStream(source)` called from `main.tsx`. Inside it, call `invalidate("results")` when `p.status === "completed"`.
   - `AgentFeed`: `resource("agent", source.getAgentActivity)`.
   - Wrap each `TabPanel` body in `Center.tsx` and the `AgentFeed` `Suspense` in `Dock.tsx` with `<ErrorBoundary fallback={(e, reset) => <PanelError error={e} reset={reset} />}>`, **inside** the `Suspense`. Also wrap `ProcessCanvas`, so a React Flow crash cannot blank the shell.

## Repo conventions to follow

- Kit components take plain props (`UI-ARCHITECTURE.md §3`). Strings come from `t()` (`§4`).
- Kit specimen exemplar: `apps/web/src/kit/specimens.tsx`.

## Steps

1. Write the test first, `apps/web/test/resource.test.ts`: the same key returns the same promise, `invalidate` makes the next call reload, and listeners fire.
2. Add `ErrorBoundary`, its specimen and its CUSTOM-COMPONENTS entry. Add a kit test case: rendering a child that throws shows the fallback (use `react-dom/server` `renderToString` like `kit.test.tsx`, or skip if SSR does not invoke boundaries and note it).
3. Add `resource.ts`, `PanelError`, the locale keys and the wiring.

## Boundaries

- Do not introduce TanStack Query or a router loader in this plan. Keep it to the minimal cache.
- Do not change `WorkspaceSource`.

## Verification

- **Mechanical**: `pnpm check` is green (this includes the components and kit checks) and the React Doctor score is not lower.
- **Behavior check**: temporarily make `getResults` in `source.ts` reject (local edit, reverted afterwards). The Results tab shows `PanelError`, the rest of the workspace keeps working, and "Try again" retries. Run an experiment to completion. The Results tab refetches (put a breakpoint on `getResults`).
- **Done when**: no single panel failure blanks the app, and results refresh after an experiment.

---

# 007 — A single `useDraft` for edit-in-place fields

- **Status**: TODO
- **Severity**: MEDIUM
- **Category**: Bugs & correctness
- **Rule**: `react-doctor/no-derived-useState` (`PropertiesPanel.tsx:67`), `react-doctor/no-event-handler` (`packages/ui/src/Input.tsx:118`)
- **Estimated scope**: 1 new hook and 2 call sites

## Problem

```tsx
// apps/web/src/workspace/properties/PropertiesPanel.tsx:67, 79-86
const [name, setName] = useState(block.name);
…
<Input value={name} onChange={(e) => setName(e.target.value)}
  onBlur={() => store.getState().rename(block.id, name)} … />
```

`BlockProperties` is keyed by `block.id` (line 46), so `name` resets only when the selection changes. Repro: select a block, double-click it on the canvas, rename it to "X" and press Enter. The panel still shows the old name. Click into the panel name field and click away, and the block is renamed back. The same happens after ⌘Z of a rename, and with any MCP agent edit, which the PRD makes a first-class flow.

```tsx
// packages/ui/src/Input.tsx:117-120. Draft re-synced through an effect (extra render per change)
const [draft, setDraft] = useState(() => String(value));
const [focused, setFocused] = useState(false);
useEffect(() => {
  if (!focused) setDraft(String(value));
}, [value, focused]);
```

The correct pattern already exists at `apps/web/src/workspace/properties/fields.tsx:64` (`useState<string | null>(null)`). The bug happens because there is no shared primitive, so each field reinvents one.

## Target

Following the canonical recipe (derive from the prop during render; keep local state only for the edit session), add `packages/ui/src/useDraft.ts`, exported from `index.ts`:

```ts
import { useState } from "react";

/** Local text while editing; otherwise always shows the live value. */
export function useDraft<T>(value: T, format: (v: T) => string = String) {
  const [draft, setDraft] = useState<string | null>(null);
  return {
    text: draft ?? format(value),
    editing: draft !== null,
    change: (text: string) => setDraft(text),
    /** Ends the edit session; returns the text the user typed (or null if they never typed). */
    finish: (): string | null => {
      const d = draft;
      setDraft(null);
      return d;
    },
    cancel: () => setDraft(null),
  };
}
```

`PropertiesPanel.tsx`:

```tsx
const name = useDraft(block.name);
<Input value={name.text} onChange={(e) => name.change(e.target.value)}
  onBlur={() => { const typed = name.finish(); if (typed !== null) store.getState().rename(block.id, typed); }}
  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { name.cancel(); e.currentTarget.blur(); } }} … />
```

`NumberInput` (`Input.tsx:117-140`): replace the `draft`, `focused` and effect trio with `const d = useDraft(value);`. Compute `parsed` from `d.text`. `commit()` becomes `const typed = d.finish(); const p = typed === null ? null : parseNumber(typed, …); if (p !== null && p !== value) onChange(p);`. Escape calls `d.cancel()`. Keep `ArrowUp`/`ArrowDown` behavior: they call `onChange` directly and then `d.cancel()`. Keep the invalid styling driven by `d.editing && parsed === null`.

Note: Enter currently commits **and keeps focus** (`Input.tsx:128-130`). Preserve that. After `finish()`, the field shows `value`, which `onChange` has just updated.

## Repo conventions to follow

- Kit hooks live next to components in `packages/ui/src/`, exported from `index.ts` (exemplar: the `useToast` export).
- Keep `NumberInput`'s public props unchanged.

## Steps

1. Write the test first. Add `useDraft` cases in a new `packages/ui/test/use-draft.test.ts`, or in `apps/web/test/` if packages/ui has no test dir; check `vitest.config.ts` includes. Testing the pure state transitions with a tiny `renderHook`-free harness is fine. Also add a regression test proving the bug: the stale-copy behavior. If a DOM environment is unavailable (`environment: "node"`), document the manual repro instead.
2. Add `useDraft` and convert both call sites.
3. Grep for other `useState(props.x)` mirrors: `rg "useState\((value|block|props)\." apps/web/src packages/ui/src`. Convert any edit-in-place field the same way. Leave `RenameInput` (`BlockNode.tsx:195`) as it is: it is intentionally session-scoped.

## Boundaries

- Do not change field visuals or `data-handle`s.
- Do not change the `onChange` contract of `NumberInput`.

## Verification

- **Mechanical**: `pnpm check` is green. React Doctor no longer reports `no-derived-useState` at `PropertiesPanel.tsx` or `no-event-handler` at `Input.tsx`, and the score is not lower.
- **Behavior check**: run the repro above. After the canvas rename, the panel shows "X" immediately, and focusing and blurring the field changes nothing. In a NumberInput, type an invalid value: it shows invalid and Escape restores it. ArrowUp steps the value. Undo while the field is not focused updates it.
- **Done when**: the repro is fixed and NumberInput behaves as before.

---

# 008 — Cancel-safe layout drags

- **Status**: TODO
- **Severity**: MEDIUM
- **Category**: Bugs & correctness
- **Rule**: `react-doctor/pointer-capture-needs-cancel-handler`
- **Estimated scope**: 1 file (~15 lines)

## Problem

```tsx
// apps/web/src/workspace/layout/LayoutView.tsx:155
e.currentTarget.setPointerCapture(e.pointerId);
// :188-211. Cleanup lives only in onPointerUp
function onPointerUp() { const d = drag.current; drag.current = null; if (d?.kind === "move") { store.getState().endGesture(…); … setMoving(null); } }
// :236-241
onPointerUp={onPointerUp}
className={cx("block touch-none", drag.current?.kind === "pan" ? "cursor-grabbing" : "cursor-default")}
```

If the browser cancels the pointer (OS gesture, alt-tab mid-drag, touch interruption) or capture is lost, `onPointerUp` never runs. `drag.current` stays set, so later hover moves keep dragging the footprint or panning, and the model's gesture stays open (`history.gestureBase` is non-null until the next commit). Separately, line 241 reads a ref during render, so the grabbing cursor appears only if something else re-renders.

## Target

Following the canonical recipe (send pointer-cancel and lost-capture to the same cleanup as pointer-up):

```tsx
onPointerUp={endDrag}
onPointerCancel={endDrag}
onLostPointerCapture={endDrag}
className={cx("block touch-none", panning ? "cursor-grabbing" : "cursor-default")}
```

- Rename `onPointerUp` to `endDrag`. Make it idempotent: it already returns early when `drag.current` is null, because it reads and then clears the ref. Keep that order.
- Add `const [panning, setPanning] = useState(false);`. Call `setPanning(true)` where `drag.current = { kind: "pan", … }` is set (line 171) and `setPanning(false)` in `endDrag`.

## Steps

1. Apply the Target edits.
2. Check that `endDrag` runs exactly once per drag: `pointerup` releases capture, which fires `lostpointercapture`. The second call sees `drag.current === null` and does nothing. Confirm by reading the code. No toast may appear twice.

## Boundaries

- Do not change the snapping, toast or gesture labels.

## Verification

- **Mechanical**: the React Doctor diagnostic at `LayoutView.tsx:236` clears, `pnpm check` is green and the score is not lower.
- **Behavior check**: on the Layout tab, drag a footprint and press ⌘Tab mid-drag. When you come back, moving the mouse does not move the footprint, and ⌘Z undoes the partial move as one step. Drag an empty area: the cursor shows grabbing while panning.
- **Done when**: both checks pass and the travel-time toast fires once per move.

---

# 009 — Take command subscriptions out of `Shell`

- **Status**: TODO
- **Severity**: MEDIUM
- **Category**: Performance
- **Rule**: Beyond the scan
- **Estimated scope**: 3 files

## Problem

```tsx
// apps/web/src/workspace/Shell.tsx:15-23
export function Shell() {
  …
  const commands = useCommands();
  useGlobalShortcuts(commands);
  return ( <div …><Toolbar commands={commands} /> … <Center/> … <Dock/> … <PropertiesPanel/> … <CommandPalette commands={commands} /> … );
```

`useCommands` (`commands.tsx:74-85`) subscribes to run status, undo, redo, revision, dirty, selection, keymap and problems. Every change re-renders `Shell`. With no memoization and no compiler, that re-renders every child: Toolbar, LeftRail, Center, ProcessCanvas (rebuilding the ContextMenu entries), LayoutView, Dock and PropertiesPanel. Every click that changes selection and every edit (dirty and undo flip) pays for the whole workspace.

## Target

```tsx
// Shell.tsx
export function Shell() {
  const leftCollapsed = …; const dockCollapsed = …;
  return (
    <div className="flex h-full flex-col">
      <GlobalShortcuts />
      <Toolbar />
      …unchanged…
      <CommandPalette />
      <ShortcutsDialog />
    </div>
  );
}
// shortcuts.tsx
export function GlobalShortcuts() { useGlobalShortcuts(useCommands()); return null; }
```

`Toolbar` and `CommandPalette` call `useCommands()` themselves instead of taking a `commands` prop. Remove the prop from their signatures and from every call site (`rg "commands={commands}" apps/web/src`).

## Steps

1. Add `GlobalShortcuts` to `shortcuts.tsx`.
2. Change `Toolbar` and `CommandPalette` to call `useCommands()` internally. `RunControls` keeps receiving `commands` from `Toolbar`.
3. Strip `useCommands` and `useGlobalShortcuts` from `Shell`.

## Boundaries

- Do not change command definitions or keymaps.
- Do not add `memo` to children in this plan.

## Verification

- **Mechanical**: `pnpm check` is green and the React Doctor score is not lower.
- **Behavior check**: Profiler, then click three different nodes on the Process canvas. Before: `Shell`, `LeftRail`, `Dock` and `Center` commit on each click. After: only Toolbar, PropertiesPanel, ProcessCanvas (its own `selection` selector), CommandPalette and the components that select `selection` commit. Every shortcut (⌘K, ⌘Z, Space, ⌘1–5, ⌘J) still works.
- **Done when**: the Profiler shows `Shell` not committing on selection or edit.

---

# 010 — Fix stale scenario names in Results charts

- **Status**: TODO
- **Severity**: LOW
- **Category**: Bugs & correctness
- **Rule**: `react-doctor/exhaustive-deps`
- **Estimated scope**: 1 file (~6 lines)

## Problem

```tsx
// apps/web/src/workspace/results/ResultsView.tsx:37, 46-49
const name = (id: string) => project.scenarios.find((s) => s.id === id)?.name ?? id;
…
// biome-ignore lint/correctness/useExhaustiveDependencies: theme changes the CSS variables the options read
const wip = useMemo(() => wipOption(results.scenarios, name), [results, theme]);
// biome-ignore lint/correctness/useExhaustiveDependencies: theme changes the CSS variables the options read
const histogram = useMemo(() => histogramOption(results.scenarios, name), [results, theme]);
```

The suppression was written to justify adding `theme`, but it also hides that `name` (that is, `project.scenarios`) is missing. A renamed scenario keeps its old legend label.

## Target

Following the canonical recipe (stabilize the recreated function, then list it):

```tsx
const name = useCallback(
  (id: string) => project.scenarios.find((s) => s.id === id)?.name ?? id,
  [project.scenarios],
);
// biome-ignore lint/correctness/useExhaustiveDependencies: theme changes the CSS variables the options read
const wip = useMemo(() => wipOption(results.scenarios, name), [results, name, theme]);
// biome-ignore lint/correctness/useExhaustiveDependencies: theme changes the CSS variables the options read
const histogram = useMemo(() => histogramOption(results.scenarios, name), [results, name, theme]);
```

## Steps

1. Apply the change and add `useCallback` to the React import.
2. Keep both biome-ignore comments: `theme` is still an intentional extra dependency.

## Verification

- **Mechanical**: both React Doctor diagnostics clear, `pnpm check` is green and the score is not lower.
- **Behavior check**: the Results tab renders the same charts. Switching themes still recolours them.
- **Done when**: the diagnostics are clear and the charts are unchanged.
