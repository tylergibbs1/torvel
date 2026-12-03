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

The user chose Pascal editor's design identity and components (github.com/pascalorg/editor, `packages/viewer/src/ui/theme.css`, `packages/editor/src/components/ui/**`, MIT — attribution in `THIRD-PARTY-NOTICES.md`). This section overrides the token table and geometry below where they conflict; AnyLogic-familiar structure (panel placement, vocabulary, green Run) is unchanged.

- **Surfaces (zinc graphite):** dark — canvas #09090B (behind panels / viewport), background #111113, card #18181B, popover #161618, raised/control #232327, selected #33333A; light — canvas #F6F6F7, background #FFFFFF, raised #ECECEF, control #FFFFFF, selected #FFFFFF. Panels sit on the canvas as cards with a 10px radius; the stage (central workspace) has a 16px top-left radius.
- **Primary is monochrome:** primary buttons are foreground-filled (near-black in light, near-white in dark). The **Run button stays green** (AnyLogic familiarity + "go" semantics); it is the only coloured button.
- **Accent is violet, used like Pascal:** focus ring, selection (canvas selection, selected tree row tint `violet-soft`, selected segment emphasis), active tool. Values: #8B5CF6 accent, soft rgba(139,92,246,.12/.16), ink #6D28D9 light / #C4B5FD dark. Signal orange is retired. State, series and accent colours must stay mutually distinguishable (re-derive setup/series hues away from violet; the tokens test enforces AA + CVD separation).
- **Elevation, not just hairlines:** Pascal's 0–6 elevation scale (light: ambient ring + doubling diffusion layers; dark: inset top highlight + rim + grounding drop). Cards elevation-1/2, popovers/menus 4–5, dialogs 6. Controls get `control-shadow`; the selected segment of segmented controls/tabs is a raised `selected` surface (`selected-shadow`) on a `raised` track. Hairlines remain inside dense data (tables, run cells, property rows) — data stays instrument-like.
- **Shape:** `--radius` 0.625rem (10px); md 8px for controls, sm 6px for chips; pills `rounded-full`; `corner-shape: squircle` as progressive enhancement.
- **Floating surfaces:** overlays on canvases use the frosted floating surface (see UI-ARCHITECTURE §10); docks dark-scoped.
- **Type & density unchanged:** Inter + JetBrains Mono, 11px floor, 13px default, tabular numerals, big-number KPIs.
- **Motion:** springs with no bounce, 0.3–0.4s for panels; 100–180ms ease-out (cubic-bezier(.22,1,.36,1)) for hovers/callouts; theme cross-fade 700ms on the 3D background; reduced-motion respected.

## Tokens

`packages/ui/src/tokens.ts` is the source of truth; `tokens.css` is generated from it. `packages/ui/test/tokens.test.ts` measures every pair below in both themes and fails on a regression, so the numbers here are what the test enforces (WCAG 2 ratio, min–max across bg and surface-1/2/3).

| Token                            | Dark                                                                                                               | Light                                                                                                              | Role and measured contrast                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bg` / `surface-1` / `-2` / `-3` | #0B0B0C / #111113 / #17171A / #1E1E22                                                                              | #F4F4F2 / #FAFAF9 / #F2F2F0 / #E8E8E5                                                                              | Surfaces                                                                                                                                                                              |
| `line` / `line-strong`           | white 7 % / 12 %                                                                                                   | ink 8 % / 14 %                                                                                                     | Decorative hairlines only (below 3:1 on purpose)                                                                                                                                      |
| `line-control`                   | #6C6C74                                                                                                            | #808088                                                                                                            | Frame of an editable field, 3.19–3.78                                                                                                                                                 |
| `text`                           | #EDEDEF                                                                                                            | #111113                                                                                                            | Body text, ≥14.2                                                                                                                                                                      |
| `text-muted`                     | #9A9AA2                                                                                                            | #4B4B52                                                                                                            | Secondary text, 5.95–8.28                                                                                                                                                             |
| `text-faint`                     | #86868E                                                                                                            | #66666E                                                                                                            | Units, hints, axis labels, 4.60–5.45                                                                                                                                                  |
| `brand`                          | #FF6B2C                                                                                                            | #CF4802                                                                                                            | Signal orange as a fill: selection, primary action, focus ring, the "now" playhead. Use sparingly. Ring ≥3.73. Label on it (`brand-fg`) 6.94 dark / 4.58 light                        |
| `brand-text`                     | #FF6B2C                                                                                                            | #AF3C03                                                                                                            | The orange as text, 4.93–6.92, and ≥4.5 on `brand-soft`                                                                                                                               |
| `run`                            | #2FBF71                                                                                                            | #15803D                                                                                                            | Green Run button; label 7.95 / 5.02. Green means "running" both on the button and for the busy state                                                                                  |
| `danger` / `success` / `warning` | #FF5C7A / #4ADE80 / #F5B83D                                                                                        | #9F1239 / #166534 / #8A5300                                                                                        | Text roles (errors, better/worse deltas, warnings), ≥5.16, and ≥4.5 on their own tints                                                                                                |
| `state-*`                        | busy #4ADE80 · idle #6C6C74 · blocked #F5B83D · starved #60A5FA · down #FF5C7A · setup #C4B5FD · off-shift #A1A1AA | busy #15803D · idle #808088 · blocked #A16207 · starved #1D4ED8 · down #E11D48 · setup #8B5CF6 · off-shift #52525B | Block states as glyphs, bars and meter ticks only, ≥3.19 (1.4.11). Never as text: use the text roles                                                                                  |
| `series-1…4`                     | #9A9AA2 · #2DD4BF · #E879F9 · #EDEDEF                                                                              | #4B4B52 · #0891B2 · #A21CAF · #111113                                                                              | Scenario identity in charts: baseline neutral, then teal and magenta (≥20° from every state hue and brand), then the text neutral. Each series also has its own dash. ≥3 on surface-1 |

State colours are Tailwind-400-level in dark and darker in light, not desaturated: at 6–10 px they must hold 3:1. They stay quiet by staying small. No palette keeps seven states apart for every colour-vision type (deutan blocked/down measures ΔE 4.9 in light), so **colour never carries a state alone**: StatusDot gives each state a shape (busy ● disc, idle ○ ring, blocked ■ square, starved ▽ hollow triangle, down ✕ cross, setup ◆ diamond, off-shift ▬ bar) and an accessible name, and every surface that shows states has a StateLegend. Stacked state bars add a fill pattern per state. Result significance is written as "better" or "worse", not shown by colour alone.

Text passes WCAG 2.2 AA (4.5:1) in both themes; non-text UI (state glyphs, field frames, focus ring, chart lines) passes 3:1.

Type

- UI: **Inter Variable** (or Geist) with `font-feature-settings: "cv11","ss01"`; sizes 11/12/13/15/20/32/56, and 11 px is the floor (`fontSize` in tokens.ts has no smaller step, and the `text-N` utilities are generated from it). Default UI text 13px. Tracking lives in the size token (20: -0.01em, 32: -0.02em, 56: -0.03em), never as arbitrary `tracking-[…]`. Headings wrap balanced and paragraphs pretty (base CSS). Negative numbers use the minus sign (−), ranges the en dash (–).
- Mono: **JetBrains Mono / Geist Mono** for values, IDs, sim clock, logs. Always `tabular-nums`.
- No eyebrows (no small uppercase labels above headings). Labels sit inline-left of values or as field labels in sentence case.

Geometry

- Radius: 6px controls, 8px panels, 2px meters/bars. Hairline 1px borders instead of shadows inside the app chrome; shadows only for floating layers (palette, popovers).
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
