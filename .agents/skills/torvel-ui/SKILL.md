---
name: torvel-ui
description: Use when building or changing UI in apps/web or packages/ui, including canvases, panels and the desktop shell.
---

# UI

The binding rules are in `docs/UI-ARCHITECTURE.md` and the visual system in `docs/DESIGN.md`. In short:

- **Commands, not handlers.** A button, menu item or shortcut runs a registry command. Forms only build command params.
- **shadcn first.** Use the kit in `packages/ui`. A component that is not a shadcn component needs an entry in `packages/ui/CUSTOM-COMPONENTS.md`.
- **No raw elements** (`<button>`, `<input>`, `<select>`, `<dialog>`, tables) outside the kit, no hex colours, no arbitrary px classes, tokens only.
- **Shared controls** (§11). One selection (`apps/web/src/state/ui-store.ts`), one keymap, one wheel mapping (`apps/web/src/workspace/canvas/wheel.ts`), one camera bus. A control that behaves differently in one canvas is a bug.
- **Options live in the tool**, not in Settings. Do not add a setting to hide a wrong behaviour.
- **Icons** are the kit's own: `<Icon name="…">` from `@torvel/ui` (glyphs in `packages/ui/src/icon-paths.ts`), other products' logos `<BrandLogo>`. Icon libraries are lint-banned and `packages/ui/components.json` sets `iconLibrary: "torvel"`, so `shadcn add` leaves its `IconPlaceholder` for you to swap for `<Icon>`.
- **Every state is designed**: empty, loading, error, disabled (with its reason), and the agent-pending outline.
- **Nothing moves unless the user moved it.** Reserve the slot of anything that comes and goes (fixed widths, `tnum`, `invisible` placeholders); fold panels in place; a skeleton mirrors its own view's boxes and never shows "empty" while loading.
- **Text** goes through `t()`; see the `torvel-ui-text` skill.
- Design tokens are generated: after changing `packages/ui/src/tokens.ts`, run `pnpm gen:tokens` and `pnpm gen:design-md`.

## Checks

- `pnpm check:ui-discipline` (raw elements, colours, literals, chrome colour, analysis colour, wheel handlers).
- `pnpm check:components` (shadcn or listed custom component).
- `pnpm check:design-md` (DESIGN.md and its served copy are current).
- `pnpm check:layers` (packages below the UI never import it).
- `pnpm check:layout-shift` (separate, headless Chrome, a few minutes): replays every action and loading state in `apps/web/scripts/layout-shift/actions.ts` and fails on a move the user did not make or a skeleton that matches worse than `apps/web/scripts/layout-shift/baseline.json`. Run it after changing layout; see `docs/audits/layout-stability.md`.
- `pnpm check:timings` (separate, headless Chrome, about a minute): builds the app, drives the production-line sample through boot, 3D, a run, a scrub and an experiment, and fails when a timing is over its budget in `apps/web/src/lib/timing-budgets.ts` or slower than `apps/web/scripts/timings/baseline.json` allows (`--update-baseline` only lowers entries). Wall-clock numbers move with machine load, so it is not in `pnpm check`. Time a new user-facing wait by adding a name to `apps/web/src/lib/timing-budgets.ts` and calling `timings` from `apps/web/src/lib/timings.ts`; the Console dock tab shows the latest values behind its Timings switch.
