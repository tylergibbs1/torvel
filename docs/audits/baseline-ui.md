# Baseline UI audit: apps/web + packages/ui

Checked against the `baseline-ui` checklist, docs/DESIGN.md (intent) and docs/UI-ARCHITECTURE.md (binding), in the live app at http://localhost:5199 (1512×768 viewport) and in the source. Nothing in the source has been changed. Each fix below is ready to apply. Line numbers match the tree on 2026-12-02.

Already in good shape, no change needed: no `h-screen`, a single z-index scale (only `z-10`/`z-50`), no gradients or glows, Tailwind's `size-*` used for square elements, `tnum` on data, `prefers-reduced-motion` handled globally, every icon-only button labelled through `IconButton label`.

---

## 1. Palette tiles cut off "SelectOutput" and "ResourcePool" (P1, layout)

Measured in the browser: label box 72px wide, text 74px and 78px wide. These are the two AnyLogic block names users scan for, and both show as "SelectOut…" and "ResourceP…".

`packages/ui/src/Pressable.tsx:13`

```diff
-  tile: "group h-8 w-full justify-start gap-2 rounded-md px-2 text-12 font-normal text-muted-foreground hover:text-foreground",
+  tile: "group h-8 w-full justify-start gap-1.5 rounded-md px-1.5 text-12 font-normal text-muted-foreground hover:text-foreground",
```
This gives the label 6px more (78px), enough for both names at the default 248px rail. If the rail can be narrower than that, make the palette a single column instead: `apps/web/src/workspace/LeftRail.tsx:250` `grid grid-cols-2 gap-1` → `grid grid-cols-1 gap-0.5`.

## 2. Layout view: paths and zone outlines cover the path labels (P1, hierarchy)

The text "Conveyor 1 · 9.5 m" is clipped by the Cutting footprint (it shows as "onveyor 1 · 9.5 m"), and the Rework aisle line runs through the "Assembly cell" zone label. The cause is that path labels are painted inside the path loop, before the footprints, so later shapes cover them.

`apps/web/src/workspace/layout/LayoutView.tsx`. Remove the label `<g>` from the paths loop (the block that starts with `transform={\`translate(${sx(mid.x)}…`, lines ~329–339, just after the second `<polyline>`). Then paint every path label in its own pass between the footprints map and the entities group (insert after line 407 `})}`, before `<g ref={entitiesRef}`):

```tsx
{
  layout.paths.map((p) => {
    const pts = pathPoints(layout, p);
    const mid = pointAlong(pts, 0.5);
    const isConveyor = p.via.length === 0;
    return (
      <text
        key={`label-${p.id}`}
        x={sx(mid.x)}
        y={sy(mid.y) - (isConveyor ? v.s * 0.8 : 8)}
        textAnchor="middle"
        fontSize={11}
        fill="var(--text-muted)"
        stroke="var(--bg)"
        strokeWidth={3}
        paintOrder="stroke"
        className="pointer-events-none font-mono"
      >
        {p.name} · {fmt(polylineLength(pts), 1)} m
      </text>
    );
  });
}
```
Give the zone name (line 285) the same halo so a crossing path can't strike through it:

```diff
-              <text x={sx(a.x) + 6} y={sy(a.y) + 14} fontSize={11} fill="var(--text-faint)">
+              <text x={sx(a.x) + 6} y={sy(a.y) + 14} fontSize={11} fill="var(--text-faint)" stroke="var(--bg)" strokeWidth={3} paintOrder="stroke">
```

## 3. Text below the 11px floor of the type scale (P1, typography)

DESIGN.md sets the scale at 11/12/13/15/20/32/56. The browser shows 16 text nodes at 9px (ruler numbers) and 9 at 10px (kind labels, path labels, scale bar, edge labels, T/F port marks).

- `apps/web/src/workspace/layout/LayoutView.tsx:334`, `:397`: `fontSize={10}` → `fontSize={11}` (`:334` is already covered by fix 2)
- `apps/web/src/workspace/layout/LayoutView.tsx:427`, `:442`, `:449`: `fontSize={9}` → `fontSize={11}` (the 18px ruler strip fits 11px mono)
- `apps/web/src/workspace/layout/LayoutView.tsx:490`: `font-mono text-10 text-faint` → `font-mono text-11 text-faint`
- `apps/web/src/workspace/process/edges.tsx:103`: `font-mono text-10 text-faint tnum` → `font-mono text-11 text-faint tnum`
- `apps/web/src/workspace/process/BlockNode.tsx:70`, `:76`: `font-mono text-10 text-faint` → `font-mono text-11 text-faint`

Root cause: `text-10` exists as a token (`packages/ui/src/styles.css:92-93`) even though DESIGN.md has no 10. Delete these two lines, so `text-10` stops compiling and any future use shows up in review:

```diff
-  --text-10: 10px;
-  --text-10--line-height: 14px;
```
Also add `fontSize={(9|10)}` to the `pnpm check` raw-value lint described in UI-ARCHITECTURE §3.

## 4. Headings and paragraphs never balance or pretty-wrap (P2, typography)

There are 0 uses of `text-balance` or `text-pretty` in the repo. The Experiments description (`ExperimentsView.tsx:66`) breaks with a short last line. Fix the whole class once in the base layer rather than per element.

`packages/ui/src/styles.css`, inside `@layer base`, after the `body { … }` block (line ~148):

```css
h1,
h2,
h3,
h4 {
  text-wrap: balance;
}
p {
  text-wrap: pretty;
}
```

## 5. Console's empty state has no next action (P2, empty state)

`apps/web/src/workspace/dock/ConsoleLog.tsx:49-53` shows only "The event log fills when a run starts." The checklist requires one clear action. Reuse the registered command so the label, shortcut and disabled reason stay in one place:

```diff
-        {rows.length === 0 && (
-          <div className="px-3 py-6 text-center font-sans text-13 text-muted-foreground">
-            {t("console.empty")}
-          </div>
-        )}
+        {rows.length === 0 && (
+          <div className="flex flex-col items-center gap-3 px-3 py-6 font-sans text-13 text-muted-foreground">
+            <p>{t("console.empty")}</p>
+            <CommandTextButton command={findCommand(commands, "run.toggle")} size="sm" variant="secondary">
+              {t("cmd.run.toggle")}
+            </CommandTextButton>
+          </div>
+        )}
```
Also add `const commands = useCommands();` at the top of `ConsoleLog()` (line 9), and the imports `import { CommandTextButton } from "../CommandButton.tsx";` and `import { findCommand, useCommands } from "../commands.tsx";`. (`cmd.run.toggle` is "Run model".)

## 6. Dock KPI hint is cut off (P2, layout)

At 1512px the text "Mean busy share of Services" is 151px wide but its cell gives it 134px, so it shows as "Mean busy share of Ser…". Shorten the copy rather than widen the cell.

`apps/web/src/locales/en.json:169`

```diff
-  "kpi.utilizationHint": "Mean busy share of Services",
+  "kpi.utilizationHint": "Mean across Services",
```

## 7. Hyphens in KPI details render as wide gaps (P3, typography)

The text "Time-weighted in results" shows as "Time - weighted". `Stat`'s detail line applies `tnum`, and our `tnum` utility sets `font-feature-settings: "tnum"`, which also makes punctuation tabular-width. The detail line is prose with an occasional count, not a column of numbers.

`packages/ui/src/Stat.tsx:34`

```diff
-      {detail && <div className="truncate text-11 text-faint tnum">{detail}</div>}
+      {detail && <div className="truncate text-11 text-faint">{detail}</div>}
```

## 8. Arbitrary `tracking-*` duplicates the token (P3, typography)

`--text-32` and `--text-20` already carry `-0.02em` and `-0.01em` letter-spacing (`styles.css:104,107`). The checklist bans arbitrary tracking, and UI-ARCHITECTURE §3 bans `[…]` values.

`packages/ui/src/Stat.tsx:27`

```diff
-            size === "lg" ? "text-32 tracking-[-0.02em]" : "text-20 tracking-[-0.01em]",
+            size === "lg" ? "text-32" : "text-20",
```
(`tracking-widest` on the shortcut hints in `components/command.tsx:161`, `dropdown-menu.tsx:231` and `context-menu.tsx:220` is stock shadcn and can stay.)

## 9. The initial canvas fit makes node text unreadable (P2, hierarchy)

The Process view opens at 55% zoom, so node names render at about 7px and metric lines at about 5px. A 7-block chain doesn't fit at readable zoom. Prefer a readable zoom and let the minimap show what is off-screen. The fit button also uses a different padding (`12%`) from the initial fit (`6%`).

`apps/web/src/workspace/process/ProcessCanvas.tsx:260`

```diff
-          fitViewOptions={{ padding: "6%" }}
+          fitViewOptions={{ padding: "6%", minZoom: 0.75 }}
```
`apps/web/src/workspace/process/ProcessCanvas.tsx:327`

```diff
-          onClick={() => flow.fitView({ duration: 200, padding: "12%" })}
+          onClick={() => flow.fitView({ duration: 200, padding: "6%" })}
```
(Product call: at 0.75 the Exit block starts just off the right edge at a 1512px width. If that is not acceptable, tighten node spacing in the seed layout instead.)

## 10. Lazy tabs flash a blank panel (P3, loading)

`apps/web/src/workspace/Center.tsx:54` uses `<Suspense fallback={<div className="flex-1" />}>`. Opening Layout, Experiments or Results for the first time shows an empty black panel for about a second. Give it a structural placeholder that matches the panel background, so the panel doesn't look broken:

```diff
-      <Suspense fallback={<div className="flex-1" />}>
+      <Suspense fallback={<div className="flex-1 animate-pulse bg-surface-1/40" aria-busy="true" />}>
```
(A per-view skeleton is better. Put one `Suspense` around each `TabPanel` child so Process never suspends with them.)

## 11. Resource chip text is smaller than the field next to it (P3, typography)

In Properties › Resources, the pool chip is `text-12` while the quantity field beside it is `text-13`, so the row's baseline and weight don't match.

`apps/web/src/workspace/properties/controls.tsx:174`

```diff
-              <span className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-control bg-surface-2 px-2 text-12 edge">
+              <span className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-control bg-surface-2 px-2 text-13 edge">
```

## 12. Dialog overlay ignores the scrim token (P3, colour)

`packages/ui/src/components/dialog.tsx:31` uses `bg-black/40`. Light theme defines `--scrim` as a softer `rgb(17 17 19 / 0.25)`, which this bypasses.

```diff
-        "fixed inset-0 isolate z-50 bg-black/40 duration-100 …
+        "fixed inset-0 isolate z-50 bg-scrim duration-100 …
```

---

### Lint rules that would prevent these from coming back

- Fail `pnpm check` on `text-10`, `fontSize={9|10}` and `tracking-[` in `apps/web` and `packages/ui/src/*.tsx` (fixes 3 and 8).
- Fail `pnpm check` on `bg-black/` and `bg-white/` in `packages/ui/src/components` (fix 12).
- Add a gallery and e2e test that asserts no `[data-handle^="palette:"] span` has `scrollWidth > clientWidth` at the default rail width (fix 1).
