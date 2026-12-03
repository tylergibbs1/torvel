# Colour audit: Unbuilt tokens and their use

Scope: `packages/ui/src/tokens.ts` (→ `tokens.css`), the shadcn mapping in `packages/ui/src/styles.css`, and colour use in `apps/web/src`. Intent comes from `docs/DESIGN.md`: graphite surfaces, one orange signal accent, desaturated state colours, a light theme close to AnyLogic's, WCAG 2.2 AA.

Method: every contrast value here was computed from the declared tokens (WCAG 2 ratio, with APCA Lc where it helps). Alpha tokens were composited over the surface they sit on. Colour-vision simulation uses Machado 2009 at full severity in linear sRGB, and distance is ΔE in OKLab ×100. Below about 5 the two colours read as the same at 6 px; below about 10 they are hard to tell apart. The rendered DOM text of the running app (http://localhost:5199) was measured in both themes by walking each text node to its painted background. Those results agree with the token maths.

Verdict: **Block.** Six findings are HIGH.

## Measured baseline

### Text on each surface (WCAG ratio, AA = 4.5)

| Token                   | Dark bg / s1 / s2 / s3        | Light bg / s1 / s2 / s3                 |
| ----------------------- | ----------------------------- | --------------------------------------- |
| `text`                  | 16.8 / 16.1 / 15.3 / 14.2     | 17.1 / 18.1 / 16.8 / 15.4               |
| `text-muted`            | 7.04 / 6.75 / 6.40 / 5.95     | 6.11 / 6.44 / 6.00 / 5.48               |
| `text-faint`            | **3.06 / 2.94 / 2.78 / 2.59** | **2.95 / 3.11 / 2.90 / 2.65**           |
| `brand` as text         | 6.92 / 6.64 / 6.30 / 5.85     | **3.23 / 3.40 / 3.17 / 2.89**           |
| `state-down` as text    | 5.36 / 5.14 / 4.87 / 4.52     | **4.27** / 4.50 / **4.19 / 3.83**       |
| `state-busy` as text    | pass (≥9.5)                   | **2.99 / 3.16 / 2.94 / 2.68**           |
| `state-blocked` as text | pass (≥9.3)                   | **2.89 / 3.05 / 2.84 / 2.59**           |
| `state-starved` as text | pass                          | **4.69** ok on bg/s1/s2, **4.21** on s3 |

### Filled controls

| Pair                                                                                    | Dark                                                         | Light                                                            |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------- |
| `brand-fg` on `brand` (primary button)                                                  | 6.94                                                         | **3.55**                                                         |
| `run-fg` on `run` (Run button)                                                          | 7.95                                                         | **3.49**                                                         |
| `run-fg` on `run-hover`                                                                 | 9.37                                                         | **4.39**                                                         |
| `destructive` text on `destructive/20` (dark) or `/10` (light), shadcn button and badge | **4.38–3.62**                                                | **3.85–3.30**                                                    |
| `brand` on `brand-soft` over s1 (accent Badge)                                          | 5.55                                                         | **2.95**                                                         |
| State Badge text on its 12–14 % tint over s2                                            | busy 8.1, blocked 7.6, starved 5.6, setup 5.3, **down 4.23** | **busy 2.60, blocked 2.47, starved 3.82, down 3.38, setup 4.16** |

### Non-text (WCAG 1.4.11, 3:1)

| Token                                   | Dark bg / s1 / s2 / s3        | Light bg / s1 / s2 / s3                                      |
| --------------------------------------- | ----------------------------- | ------------------------------------------------------------ |
| `line`                                  | 1.16–1.22                     | 1.18                                                         |
| `line-strong` (= shadcn `--input`)      | 1.34–1.44                     | 1.34                                                         |
| `brand` (focus outline, selection ring) | 5.85–6.92                     | 3.23 / 3.40 / 3.17 / **2.89**                                |
| `ring/50` halo (shadcn focus)           | **2.40–2.48**                 | **1.74–1.85**                                                |
| `state-idle`                            | **3.06 / 2.94 / 2.78 / 2.59** | **2.33 / 2.45 / 2.29 / 2.09**                                |
| `state-busy`                            | ≥9.5                          | **2.99** / 3.16 / **2.94 / 2.68**                            |
| `state-blocked`                         | ≥9.3                          | **2.89** / 3.05 / **2.84 / 2.59**                            |
| `state-starved` / `down` / `setup`      | pass                          | pass, except down 3.83 and setup 4.64 on s3, which also pass |

The node card is `bg-surface-2` (`BlockNode.tsx:33`), so the s2 column is the one that matters for state dots.

### Colour-vision deficiency: closest state pairs (ΔE OKLab ×100)

| Theme | Normal                | Protan                              | Deutan                                   | Tritan           |
| ----- | --------------------- | ----------------------------------- | ---------------------------------------- | ---------------- |
| Dark  | starved/setup 10.2    | starved/setup 4.6, idle/down 3.6    | **starved/setup 0.3**, busy/blocked 7.9  | busy/starved 9.8 |
| Light | blocked/**brand** 6.5 | starved/setup 3.4, busy/blocked 6.2 | **starved/setup 0.4**, **busy/down 2.7** | busy/starved 8.9 |

The stacked utilisation bar (`ResultsView.tsx:385`, `RunCells.tsx:93`) puts busy, blocked, starved and down side by side. In light deutan, busy and down measure 2.7, so a red-green deficient user cannot tell productive time from breakdown time.

### Rendered DOM check (dark and light, default workspace)

Failing text found: `text-faint` at 11–12 px (48 nodes, 2.78–3.11), the command-bar placeholder "Search or run…" (2.72 dark, 2.90 light), and palette group labels (2.94 / 3.11). Light only: Run button label 3.49, `text-brand` "active" 2.95, `text-busy` deltas 3.16, `text-blocked` 2.64, and `text-down` deltas at 4.495, just under 4.5.

## Findings

### Measure the rendered pair: text contrast

| Severity | Location                                                                                                                                                                                                                                                                                                                                 | Before                                                                                    | After                                                                                                                                                                                                                                        | Why                                                                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HIGH     | `tokens.ts:18`, `:52`. Used about 87 times: units, CI note, field hints, block kind under the node name, axis labels, layout coordinates (`ResultsView.tsx:146,198,202,227,242,245`, `fields.tsx:102`, `BlockNode.tsx:53`, `LayoutView.tsx:285,398,428,443,449`, ECharts axes `ResultsView.tsx:326,331`, `Pressable.tsx:19` placeholder) | dark `#5e5e66`, light `#8e8e96` (2.59–3.11)                                               | dark `#86868e` (4.60–5.45), light `#66666e` (4.63–5.45)                                                                                                                                                                                      | `text-faint` carries real information at 9–12 px and fails 4.5:1 on every surface in both themes. In light, also darken `text-muted` to `#4b4b52` (7.05–8.28) so the muted and faint steps stay apart. |
| HIGH     | `tokens.ts:53-54` and every `bg-primary` / `bg-brand` button                                                                                                                                                                                                                                                                             | light `brand #e85a1c` with white text, 3.55                                               | light `brand #cf4802`, white 4.58                                                                                                                                                                                                            | The primary action label fails AA in light. DESIGN.md says "#E85A1C for contrast" and "Both pass WCAG 2.2 AA for text". The first claim is wrong, and the second only holds for the dark theme.        |
| HIGH     | `text-brand` at `LeftRail.tsx:151`, `LayoutView.tsx:512,515`, `PropertiesPanel.tsx:312`, `Tree.tsx:203`, `ExperimentsView.tsx:208`, `Badge.tsx:9`                                                                                                                                                                                        | `text-brand`, light 2.89–3.40 (2.95 on `brand-soft`)                                      | New token `brand-text`: dark `#ff6b2c`, light `#af3c03` (4.93–5.80, and 4.6+ on a 12 % brand tint over s2)                                                                                                                                   | A fill colour is being used in a text role. Per "use a token only in its role", add the text token.                                                                                                    |
| HIGH     | `tokens.ts:56-57`, `button.tsx:20`                                                                                                                                                                                                                                                                                                       | light `run #1f9d58` / `run-hover #1a8a4d` with white, 3.49 / 4.39                         | light `run #15803d` (5.02) / `run-hover #166534` (7.13)                                                                                                                                                                                      | The Run button label fails in light.                                                                                                                                                                   |
| HIGH     | `text-busy` / `text-down` / `text-blocked` as text: `ResultsView.tsx:236-237`, `ConsoleLog.tsx:63-65`, `fields.tsx:102`, `controls.tsx:177`, `AgentFeed.tsx:55,59`, `ProblemsList.tsx`; `Badge.tsx:10-14`; shadcn `destructive` button and badge                                                                                         | State fills reused as text. Light 2.47–4.5; dark down on tint 4.23; destructive 3.30–4.38 | Add text-role tokens: `danger` dark `#ff5c7a` / light `#be123c`; `success` dark `#4ade80` / light `#166534`; `warning` dark `#f5b83d` / light `#955900`. Inline text uses those. State Badges render `text-fg` plus a StatusDot on the tint. | State colours are tuned for 6 px dots, not for text. Measured with the proposed values: danger on its tint is 4.54–5.07 in both themes.                                                                |

### Non-text contrast: dots, borders, focus

| Severity | Location                                                                                                           | Before                                                                   | After                                                                                                                                                                                                | Why                                                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HIGH     | `tokens.ts:34`, `:68` (StatusDot, Toolbar MCP chip `Toolbar.tsx:208`, Layout state dot)                            | idle dark `#5e5e66` (2.78 on s2), light `#a1a1aa` (2.29)                 | idle dark `#6c6c74` (3.19–3.78), light `#808088` (3.19–3.75)                                                                                                                                         | The idle state dot is below 3:1, and it shares its value with `text-faint`. Give it its own value so the two roles can drift apart.                                                                                                                     |
| MEDIUM   | `tokens.ts:67,69`                                                                                                  | light busy `#16a34a` (2.68–3.16), blocked `#d97706` (2.59–3.05)          | light busy `#15803d` (4.09–4.80), blocked `#a16207` (4.01–4.71)                                                                                                                                      | State dots and meter ticks fall below 3:1 on s2 and s3 in light. The blocked change also moves its hue from 58° to 66°, away from brand at 40°. Before, blocked vs brand measured ΔE 6.5 with normal vision, so a blocked dot read as selection orange. |
| MEDIUM   | `styles.css:32` (`--input: var(--line-strong)`), `Input.tsx:13` (`border-line` on `bg-surface-2` inside s1 panels) | Field boundary 1.18–1.44 against an s2 fill that is about 1.05 from s1   | New `line-control`: dark `#6c6c74` (3.19–3.78), light `#808088` (3.19–3.75). Map `--input` to it and use it for the field frame. Keep `line` and `line-strong` for decorative hairlines.             | A text field has no boundary that reaches 3:1, so it is identified only by its label and placeholder (1.4.11).                                                                                                                                          |
| MEDIUM   | `components/*.tsx` `focus-visible:ring-3 ring-ring/50`; `:focus-visible` outline `styles.css:157`                  | Halo at 50 % alpha measures 1.74–2.48; light solid brand ring 2.89 on s3 | With light `brand #cf4802` the solid ring reaches 3.73–4.39. Have the shadcn focus use a solid `ring-ring` (1–2 px) instead of `/50`, or keep the halo but always pair it with a solid `border-ring` | The visible focus indicator must reach 3:1. Only the 1 px `border-ring` passes today, and in light it fails on s3.                                                                                                                                      |

### One colour, one meaning, and never colour alone

| Severity | Location                                                                                                                                                                                         | Before                                                                                              | After                                                                                                                                                                                                                                                               | Why                                                                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HIGH     | `StatusDot.tsx`, `BlockNode.tsx:55`, `LeftRail.tsx:101`, `RunCells.tsx:74` and `StateBar` `:93`, `LayoutView.tsx:379` (r=3 circle with no label), `Meter.tsx`, `ResultsView.tsx:385` stacked bar | State shown by dot or tick colour alone; the dot's `aria-label` does not help sighted CVD users     | Give each state a shape: busy filled ●, idle hollow ○, blocked ■, starved ◌ (ring), down ✕ or ▲, setup ◆. In stacked bars, add hatching for down and setup and a direct label or tooltip per segment. Show the state name in the Properties header next to the dot. | Deutan starved/setup measures ΔE 0.3–0.4 and light deutan busy/down 2.7. No palette can keep six states plus orange apart for every CVD type, so shape has to carry the meaning.                                                                                                                                     |
| MEDIUM   | `tokens.ts:38,72`                                                                                                                                                                                | setup dark `#a78bfa`, light `#7c3aed`                                                               | setup dark `#c4b5fd`, light `#8b5cf6`                                                                                                                                                                                                                               | Setup now differs from starved in lightness as well as hue. Measured with the proposed set: dark starved/setup is ΔE ≥11 in deutan (from 0.3) and 7.4 in protan; light starved/setup is ΔE ≥6.4 in deutan and 7.5 in protan. Light deutan blocked/down is still 4.9, which is why the shape finding above is needed. |
| MEDIUM   | `tokens.ts:25,37`                                                                                                                                                                                | dark `down` / `danger #f43f5e`. Protan idle/down 3.6. Badge text 4.23                               | dark `state-down` and `danger` `#ff5c7a` (5.59–6.62 on surfaces, 5.0 on tint, protan idle/down 7.1, deutan busy/down 9.3)                                                                                                                                           | In protan, the down dot collapses into idle grey, so a broken machine reads as an idle one.                                                                                                                                                                                                                          |
| MEDIUM   | `docs/DESIGN.md:25` vs `tokens.ts:33-38`                                                                                                                                                         | "desaturated" state colours; the tokens are Tailwind 400s at OKLCH C 0.14–0.22, with brand at 0.195 | Either update the doc, or pull state chroma to about 0.12–0.14 in dark. The proposed light values sit at 0.12–0.22 because they must stay dark enough for 3:1.                                                                                                      | The states compete with the single signal accent. DESIGN.md's "colour that only appears when something needs your eye" gets weaker when six other saturated hues share the canvas.                                                                                                                                   |
| LOW      | `tokens.ts:22,33` and `:56,67`                                                                                                                                                                   | `run` h154 vs `state-busy` h152                                                                     | Accept and document it ("green = running"), or let the Run button use the neutral primary treatment                                                                                                                                                                 | Two meanings (the start action and a working machine) share one hue, within the 15° rule.                                                                                                                                                                                                                            |
| LOW      | `styles.css:28`                                                                                                                                                                                  | shadcn `--accent: var(--active)` (hover overlay), while DESIGN.md calls the orange `--accent`       | Note in the mapping comment that shadcn's `accent` is the hover surface. Keep `brand` as the orange's token name.                                                                                                                                                   | The same name means two roles, so it invites `bg-accent` where orange was meant.                                                                                                                                                                                                                                     |

### Chart series

| Severity | Location                                                                        | Before                                                                                                                                                     | After                                                                                                                                                                                                                                                   | Why                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MEDIUM   | `ResultsView.tsx:30` `SERIES = [text-muted, brand, state-starved, state-setup]` | Series 3 and 4 are starved and setup: deutan ΔE 0.3 dark, 0.4 light; tritan text-muted/setup 3.6 dark. Charts also reuse state hues for scenario identity. | Take series colours from their own ramp, not from state meanings, for example `series-1..4`. If you keep these tokens, apply the setup change above and give each line its own dash pattern (solid, dashed, dotted, dash-dot), with end-of-line labels. | A scenario coloured "starved blue" reads as a starvation signal (one colour, one meaning), and series 3 and 4 merge for deutan users.                                                                                   |
| LOW      | `ResultsView.tsx:219,254`                                                       | fallback `var(--text-muted-foreground)`                                                                                                                    | `var(--text-muted)`                                                                                                                                                                                                                                     | That custom property does not exist, so a fifth scenario would render with no colour at all. The fallback is a plain string that bypasses `ColorToken`. Type the fallback as `ColorToken` so the compiler catches this. |

## Proposed token values (exact)

Only changed or new entries are listed. Everything else stays as it is.

```ts
// dark
"text-faint": "#86868e",      // 4.60–5.45
"state-idle": "#6c6c74",      // 3.19–3.78
"state-down": "#ff5c7a",      // 5.59–6.62
"state-setup": "#c4b5fd",     // 9.00–10.66
danger: "#ff5c7a",            // text: 5.59–6.62; on own /20 tint 4.54–4.84
// new
"brand-text": "#ff6b2c",
success: "#4ade80",
warning: "#f5b83d",
"line-control": "#6c6c74",

// light
"text-muted": "#4b4b52",      // 7.05–8.28
"text-faint": "#66666e",      // 4.63–5.45
brand: "#cf4802",             // white 4.58; ring 3.73–4.39
"brand-soft": "rgb(207 72 2 / 0.12)",
run: "#15803d",               // white 5.02
"run-hover": "#166534",       // white 7.13
danger: "#be123c",            // 5.12–6.02; on own /10 tint 4.74–5.07
"state-busy": "#15803d",      // 4.09–4.80
"state-idle": "#808088",      // 3.19–3.75
"state-blocked": "#a16207",   // 4.01–4.71, hue 66°
"state-starved": "#1d4ed8",   // 5.46–6.42
"state-setup": "#8b5cf6",     // 3.45–4.05
// new
"brand-text": "#af3c03",      // 4.93–5.80
success: "#166534",           // 5.81–6.83
warning: "#955900",           // 4.60–5.41, hue 66° (≥25° from brand)
"line-control": "#808088",
```

Mapping changes in `styles.css`: `--input: var(--line-control)`, `--color-brand-text`, `--color-success`, `--color-warning`. `text-down` / `text-busy` / `text-blocked` as text become `text-danger` / `text-success` / `text-warning`, and `text-brand` becomes `text-brand-text`. `light state-down #e11d48` stays as it is (3.83–4.50, dots only).

DESIGN.md's light line needs the same correction: the light accent is `#CF4802`, and its text variant is `#AF3C03`.

## Stop this class of bug

1. Add a contrast test next to `packages/ui/test/primitives.test.ts`. It declares the intended pairs as data (`["text-faint", ["bg","surface-1","surface-2","surface-3"], 4.5]`, `["brand-fg","brand",4.5]`, `["state-*", surfaces, 3]`, tint pairs composited) and computes them from `colors` for both themes. Every value in this report came from exactly that computation. With the test in place, a token edit that breaks AA fails CI instead of waiting for an audit.
2. Add a CVD check to the same test: the minimum deutan, protan and tritan ΔE between state tokens must stay at or above a floor (for example 7). It also asserts that no status hue sits within 15° of `brand`.
3. Lint: forbid `text-(busy|idle|blocked|starved|setup|down)` and `text-brand` in components with an anti-slop or Biome rule, so a state fill can't come back as text.

## Verification

- Token values and both theme blocks (`:root,[data-theme="dark"]` and `[data-theme="light"]`) present. There is one switching mechanism (`data-theme`) and no `prefers-color-scheme` duplicate. Every declared colour is sRGB hex or rgb with alpha, so nothing is out of gamut.
- Contrast computed from declared pairs, alpha composited, in both themes. Every proposed value was remeasured.
- Rendered DOM text measured live in both themes on the default workspace.
- Not verified: text painted on canvas (ECharts axis and legend labels; the three.js `scene` palette); hover, active and selected states other than the defaults; the Experiments, Results and Layout tabs in the live check (their colours come from the same tokens, so the token tables apply); `prefers-contrast: more`, which the project does not handle at all.
