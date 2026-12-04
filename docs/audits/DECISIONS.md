# Decisions on the audits' open product questions

One line each: the decision, then the reason. Sources: improve-ui "Rejected or deferred", its plan stop conditions, and the baseline-ui product calls.

## Visual system

- **Scenario series colours:** dedicated `series-1…4` tokens (neutral baseline, teal, magenta, text neutral) plus a dash per series, not neutral steps plus brand. Reason: DESIGN.md reserves brand for selection and the playhead, and `tokens.test.ts` shows four neutral steps can't stay apart for every colour-vision type.
- **Δ and assumption colours:** new text-role tokens `success`, `warning`, `danger` and `brand-text`; state colours stay glyph-only, enforced by the `fill-as-text` discipline rule. Reason: one colour, one meaning, and the state fills fail 4.5:1 as text in light.
- **Badge tones:** Badge now offers neutral/accent/success/warning/danger only. Assumption chips map measured → success, imported → neutral, estimated → warning, unknown → danger. Reason: a badge always carries text, and a block state belongs to StatusDot.
- **Off-shift state:** added to the kit's `BlockState` (own token and bar shape) to mirror the engine's `offShift` station state. The web model's `BlockState` will gain it when the run feed reports it. Reason: the engine already reports it, and a state must not arrive with no shape.
- **Results hero:** the Stat row shows the scenario picked in the page-level picker (default: first candidate) with paired Δ vs baseline. Reason: it reuses the existing focus state, and "best observed" already has its own callout that says it is not a proven optimum (PRD §5).
- **Multiple comparisons:** each KPI's comparisons against the baseline are judged as one Holm family (α = 0.05). Each interval is drawn at the level Holm judged it at, so it excludes zero exactly when the verdict is significant. Reason: a family of one stays the plain paired t test, while Bonferroni simultaneous intervals would contradict Holm's verdicts wherever Holm is the more powerful. Details in DESIGN.md "Comparisons and verdicts".
- **Significance cue:** "better" / "worse" written after the Δ, in the text-role colour. Reason: a word is clear in every theme and to screen readers, and an arrow would be ambiguous for lower-is-better KPIs.
- **Dock KPI hint truncation:** shorten the copy ("Mean across Services") instead of widening the cell. Reason: the dock width is a fixed DESIGN.md panel size.
- **Kbd key names:** "Del" and "Esc" instead of "Delete" and "Escape". Reason: they are the short labels Mac and Windows keyboards both print, and they sit beside ⌘ ⇧ glyphs without making the row wider.
- **Lazy tab blank:** the Suspense fallback says "Loading view…" in the panel. Reason: a blank panel reads as broken, and a per-view skeleton isn't worth it for about one second.

## Handed to the layout owner (decided here, not implemented: the files belong to the concurrent layout agent)

- **Palette tile truncation:** keep two columns and tighten the kit `tile` padding (done in `Pressable.tsx`), which fits "SelectOutput" and "ResourcePool" at the default 248 px rail. Reason: keeps AnyLogic's dense palette, and one column would double its height.
- **Process canvas default zoom:** fit with a floor of 11/13 (≈0.85, so 13 px block text never renders under the 11 px floor), aligned to the leading edge, and the same padding on the Fit button. Reason (orchestrator, overriding 0.75 which rendered text at ~10 px): AnyLogic opens the editor near 100 %, the minimap shows what is off-screen, and 55 % puts node text near 6 px.
