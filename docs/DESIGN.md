# Unbuilt — design direction

Distilled from cosmos.so references (dark dashboards, industrial interfaces, node editors, minimal isometric factories) and PRD §5 ("dark graphite, precise typography, crisp geometry, sparse accent").

## Character

An instrument, not a website. Calm graphite surfaces, hairline structure, numbers that are large and exact, one warm signal colour that only appears when something needs your eye. It should feel like a well-made piece of lab equipment: every control has a reason, nothing decorates.

## What we took from the references

- **Near-black dashboards with huge numerals** (52.3-style hero metric, thin sans, tiny unit beside it). → Results and run panel lead with one big tabular number per KPI, unit set small and muted.
- **Instrument panels / transfer dialogs** (hairline-divided cells, mono labels, segmented bar meters, radial tick gauges). → Run panel is a grid of hairline cells; progress = segmented tick bars, not rounded pills. Mono only for values, IDs, timestamps.
- **Node editors** (dark dotted canvas, compact rectangular nodes with a header strip and port rows, coloured status dots, curved hairline edges, inspector slides in from the right). → Process canvas: dot grid, 1px edges, nodes with kind icon + name + one live metric line; status dot (idle/busy/blocked/starved/down).
- **Industrial catalogue (VKI)** — engineering grid backdrop, red-orange single accent, index numbers. → Layout view uses a metric floor grid (1 m minor / 5 m major) with tiny coordinate labels at edges.
- **Minimal isometric factories** — matte clay monochrome volumes, soft ambient occlusion, colour reserved for state. → 3D view: off-white/graphite clay materials, soft contact shadows, entities as small bright tokens; machine colour shifts only for state.

## Identity: Graphite (adopted from Pascal editor, MIT)

The user chose Pascal editor's design identity and components (github.com/pascalorg/editor, `packages/viewer/src/ui/theme.css`, `packages/editor/src/components/ui/**`, MIT — attribution in `THIRD-PARTY-NOTICES.md`). The token table and geometry below are measured from this identity; AnyLogic-familiar structure (panel placement, vocabulary, green Run) is unchanged.

- **Surfaces (zinc graphite):** dark — canvas #09090B (behind panels / viewport), background #111113, card #18181B, popover #161618, raised/control #232327, selected #33333A; light — canvas #F6F6F7, background #FFFFFF, raised #ECECEF, control #FFFFFF, selected #FFFFFF. Panels sit on the canvas as cards with a 10px radius; the stage (central workspace) has a 16px top-left radius.
- **Primary is monochrome:** primary buttons are foreground-filled (near-black in light, near-white in dark). The **Run button stays green** (AnyLogic familiarity + "go" semantics); it is the only coloured button.
- **Accent is violet, used like Pascal:** focus ring, selection (canvas selection, selected tree row tint `violet-soft`, selected segment emphasis), active tool. Values: #8B5CF6 accent, soft rgba(139,92,246,.12/.16), ink #6D28D9 light / #C4B5FD dark. Signal orange is retired. State, series and accent colours must stay mutually distinguishable (re-derive setup/series hues away from violet; the tokens test enforces AA + CVD separation).
- **Elevation, not just hairlines:** Pascal's 0–6 elevation scale (light: ambient ring + doubling diffusion layers; dark: inset top highlight + rim + grounding drop). Cards elevation-1/2, popovers/menus 4–5, dialogs 6. Controls get `control-shadow`; the selected segment of segmented controls/tabs is a raised `selected` surface (`selected-shadow`) on a `raised` track. Hairlines remain inside dense data (tables, run cells, property rows) — data stays instrument-like.
- **Shape:** `--radius` 0.625rem (10px); md 8px for controls, sm 6px for chips; pills `rounded-full`; `corner-shape: squircle` as progressive enhancement.
- **Floating surfaces:** overlays on canvases use the frosted floating surface (see UI-ARCHITECTURE §10); docks dark-scoped.
- **Type & density unchanged:** Inter + JetBrains Mono, 11px floor, 13px default, tabular numerals, big-number KPIs.
- **Motion:** springs with no bounce, 0.3–0.4s for panels; 100–180ms ease-out (cubic-bezier(.22,1,.36,1)) for hovers/callouts; theme cross-fade 700ms on the 3D background; reduced-motion respected.

## Calm by default (information density)

The user wants Pascal-level restraint: on first open you see the model and few controls. Familiar AnyLogic placement stays, but panels and detail are **summoned, not always shown** (progressive disclosure). Every capability remains reachable by keyboard, ⌘K and menus. The concrete defaults are set by docs/audits/density.md.

## Tokens

`packages/ui/src/tokens.ts` is the source of truth; `tokens.css` is generated from it. `packages/ui/test/tokens.test.ts` measures every pair below in both themes and fails on a regression, so the numbers here are what the test enforces (WCAG 2 ratio, min–max across canvas, bg, surface-1/2/3, popover, raised and control).

| Token                                         | Dark                                                                                                               | Light                                                                                                              | Role and measured contrast                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `canvas` / `bg` / `surface-1` / `-2` / `-3`   | #09090B / #111113 / #18181B / #1F1F23 / #27272B                                                                    | #F6F6F7 / #FFFFFF / #FFFFFF / #F4F4F5 / #E9E9EC                                                                    | Canvas sits behind the panel cards; `surface-1` is the card; `bg` the stage                                                                                                        |
| `popover` / `raised` / `control` / `selected` | #161618 / #232327 / #232327 / #33333A                                                                              | #FFFFFF / #ECECEF / #FFFFFF / #FFFFFF                                                                              | Menus; segmented tracks and hovers; inputs and outline buttons; the pressed segment or tab                                                                                         |
| `line` / `line-strong`                        | white 7 % / 12 %                                                                                                   | ink 7 % / 12 %                                                                                                     | Decorative hairlines only (below 3:1 on purpose)                                                                                                                                   |
| `line-control`                                | #74747E                                                                                                            | #83838D                                                                                                            | Frame of an editable field (`field-shadow`), 3.22–4.30 dark / 3.10–3.75 light                                                                                                      |
| `text`                                        | #FAFAFA                                                                                                            | #0B0B0D                                                                                                            | Body text, ≥12.0 on every surface including `selected`                                                                                                                             |
| `text-muted`                                  | #A1A1AA                                                                                                            | #52525B                                                                                                            | Secondary text, 4.89–7.76 / 6.38–7.73                                                                                                                                              |
| `text-faint`                                  | #91919B                                                                                                            | #62626C                                                                                                            | Units, hints, axis labels, 4.77–6.37 / 4.98–6.03                                                                                                                                   |
| `primary` / `primary-fg`                      | #FAFAFA / #09090B                                                                                                  | #0B0B0D / #FAFAFA                                                                                                  | Monochrome primary button, 19.1 / 18.8                                                                                                                                             |
| `accent`                                      | #8B5CF6                                                                                                            | #8B5CF6                                                                                                            | Violet as a fill or ring: focus, selection outline, active tool, progress. ≥3.49 on every surface. Label on it (`accent-fg`, white) 4.23, so only for large or bold text and icons |
| `accent-soft` / `accent-ink`                  | violet 16 % / #C4B5FD                                                                                              | violet 12 % / #6D28D9                                                                                              | Selected tree row and override chips; the violet as text, 8.06–10.78 / 5.86–7.10, and 8.07 / 6.13 on `accent-soft`                                                                 |
| `run`                                         | #2FBF71                                                                                                            | #15803D                                                                                                            | Green Run button, the only coloured button; label 7.95 / 5.02                                                                                                                      |
| `danger` / `success` / `warning`              | #FC9292 / #4ADE80 / #FBBF24                                                                                        | #991B1B / #065F46 / #92400E                                                                                        | Text roles, ≥5.85, and ≥4.5 on their own tints                                                                                                                                     |
| `state-*`                                     | busy #34D399 · idle #71717A · blocked #FBBF24 · starved #7DD3FC · down #F87171 · setup #F472B6 · off-shift #A1A1AA | busy #059669 · idle #83838D · blocked #B45309 · starved #0369A1 · down #DC2626 · setup #DB2777 · off-shift #52525B | Block states as glyphs, bars and meter ticks only, ≥3.08 / 3.10 (1.4.11); every chromatic state ≥15° of hue from the violet accent. Never as text                                  |
| `series-1…4`                                  | #A1A1AA · #A3E635 · #F0ABFC · #FAFAFA                                                                              | #52525B · #4D7C0F · #A21CAF · #0B0B0D                                                                              | Scenario identity in charts: baseline neutral, then lime and fuchsia, then the text neutral. Each also has its own dash. ≥6.91 / 4.99 on bg and surface-1                          |

Separation the test enforces in every colour-vision simulation (normal, protan, deutan, tritan; OKLab ΔE): accent against each chromatic state and series ≥9, series against each other ≥9, series against states ≥9 with ≥20° of hue.

Elevation and shadows (generated per theme): `elevation-0…6` (light: a 6 % ring plus diffusion layers of 1, 3, 6, 12, 24 and 48 px; dark: inset top highlight, rim and a grounding ring instead, since drop shadows vanish on near-black), `card-shadow` (panel cards), `popover-shadow` (menus, popovers, ⌘K, toasts), `control-shadow` (outline buttons, selects), `field-shadow` (inputs: a `line-control` inset ring, firmer than Pascal's 10 % ring so the field frame keeps 3:1) and `selected-shadow` (pressed segment). Dialogs use elevation-6.

State colours are Tailwind-400-level in dark and darker in light, not desaturated: at 6–10 px they must hold 3:1. They stay quiet by staying small. No palette keeps seven states apart for every colour-vision type (deutan blocked/down measures ΔE 4.9 in light), so **colour never carries a state alone**: StatusDot gives each state a shape (busy ● disc, idle ○ ring, blocked ■ square, starved ▽ hollow triangle, down ✕ cross, setup ◆ diamond, off-shift ▬ bar) and an accessible name, and every surface that shows states has a StateLegend. Stacked state bars add a fill pattern per state. Result significance is written as "better" or "worse", not shown by colour alone.

Text passes WCAG 2.2 AA (4.5:1) in both themes; non-text UI (state glyphs, field frames, focus ring, chart lines) passes 3:1.

Type

- UI: **Inter Variable** (or Geist) with `font-feature-settings: "cv11","ss01"`; sizes 11/12/13/15/20/32/56, and 11 px is the floor (`fontSize` in tokens.ts has no smaller step, and the `text-N` utilities are generated from it). Default UI text 13px. Tracking lives in the size token (20: -0.01em, 32: -0.02em, 56: -0.03em), never as arbitrary `tracking-[…]`. Headings wrap balanced and paragraphs pretty (base CSS). Negative numbers use the minus sign (−), ranges the en dash (–).
- Mono: **JetBrains Mono / Geist Mono** for values, IDs, sim clock, logs. Always `tabular-nums`.
- No eyebrows (no small uppercase labels above headings). Labels sit inline-left of values or as field labels in sentence case.

Geometry

- Radius (`radii` in tokens.ts): 2px meters/bars, 6px chips, 8px controls, 10px panel cards, 16px for the stage's top-left corner. `squircle` utility as progressive enhancement.
- Panels are cards on the canvas (`surface-card`: surface-1, panel radius, card-shadow), 3px inset so react-resizable-panels never clips the shadow (`PanelCard`). Hairlines stay inside dense data (tables, run cells, property rows).
- Spacing grid 4px. Panel padding 12px. Dense but breathable rows: 28px.

Motion

- 120–180ms ease-out for UI; spring for panels sliding. Respect `prefers-reduced-motion`. Simulation animation is driven by sim time, never by CSS timers.

## Familiar to AnyLogic users (the SolidCraft approach)

Our users mostly come from AnyLogic. Like SolidCraft did for SolidWorks, we keep their **mental model, layout and vocabulary** and modernize the **surface, speed and automation**. Clean-room: behaviour comes from public docs and general DES conventions; no copied icons, art, screenshots or code. AnyLogic is named only to describe familiarity/compatibility.

Keep familiar (an AnyLogic user should find things without thinking):

- **Panel placement:** Projects tree top-left, **Palette** (block library) below/beside it, graphical editor centre, **Properties** right, **Problems / Console** bottom. Same panel names.
- **Flowchart blocks:** left-to-right flowchart of compact blocks with an icon, name below/inside, input port on the left, output port(s) on the right, straight/orthogonal connectors. Drag from Palette, double-click name to rename, connect port to port.
- **Block vocabulary (display labels):** Source, Sink, Queue, Delay, **Service** (our `processor` with resource needs), Seize/Release shown as Service options, **ResourcePool**, **SelectOutput** (our `router`), Batch, **Split/Unbatch**, **MoveTo / Path** (our `transportLink`), Storage. Contract `kind` values stay neutral; the UI and command docs show these labels and accept them as aliases.
- **Properties panel:** sectioned forms (Arrivals defined by: rate / interarrival time / schedule; Delay time with distribution picker `triangular(2, 3, 5)` style text + units dropdown; Capacity; Queue capacity; Resource sets). Expression-style distribution entry like `exponential(0.5)` with live validation, as AnyLogic users type them.
- **Run model:** green ▶ Run in the top toolbar; experiments listed in the Projects tree (**Simulation**, **Parameter Variation**, **Compare Runs**, **Optimization** = our grid search). Run-time controls: play/pause, step, stop, speed ×1/×2/×10/…/virtual time, model time readout. Inspect a block during the run to see its count/state (the little live statistics popups).
- **Space:** 2D layout with walls/areas/paths like Space Markup, and a 3D window of the same model.
- **Shortcuts:** match common AnyLogic/Eclipse ones where sensible (F2 rename, Del, Ctrl/Cmd+C/V/D, Ctrl/Cmd+Z/Shift+Z, F5 run, Ctrl/Cmd+S).

Modernize:

- Dark graphite default (light theme available and close to AnyLogic's light feel), real typography, hairline geometry.
- Process / Layout / 3D / Experiments / Results as tabs of one window instead of separate run windows; run inside the editor with the animation overlaid on the flowchart.
- ⌘K command palette; inline validation with jump-to-source instead of compile errors at run time.
- Paired-difference statistics and uncertainty shown by default; assumptions register.
- Agent activity, reviewable diffs, undo per agent transaction; everything is a command (GUI = CLI = MCP).

## Layout

Left rail: Projects tree + Palette (248px, collapsible) · centre workspace with tabs Process / Layout / 3D / Experiments / Results · right Properties (320px) · bottom dock (collapsible, 220px) with run controls, model time, speed, KPI cells, Problems and Console tabs. Top toolbar: project name + revision, scenario switcher, green Run, ⌘K command palette.

## Agent experience

Agent changes appear as reviewable diffs (per-object before/after, coloured gutters), with an "Agent activity" feed showing each command, scope and result; one click to undo an agent transaction. MCP permission state (read / write / run / export) visible in the top bar as a small chip.
