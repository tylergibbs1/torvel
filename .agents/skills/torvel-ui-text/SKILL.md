---
name: torvel-ui-text
description: Use when adding or changing any user-facing string, label, tooltip or help text in the app.
---

# UI text

- Every user-facing string is a catalog message read with `t("id", vars)`. The ids and placeholders are typed, so a missing id or a wrong placeholder fails `tsc -b`.
- Add new strings in a pending file of your own, `apps/web/src/locales/pending/<topic>.json`, not in the sorted `apps/web/src/locales/en.json`. Two changes then never conflict on one file. Run `pnpm gen:messages`; the typed catalog includes pending strings at once. `pnpm fold:pending` moves them into the sorted catalog on main. An id in two places fails.
- Command labels live at `cmd.<id>` in Title Case. Everything else is sentence case.
- A counted message uses `{ one, other }` forms with `{count}`; the catalog test rejects "1 changes".
- One term per idea. Use the general DES vocabulary in `docs/DESIGN.md` and the "Vocabulary" table in `docs/CLEAN-ROOM.md`. Never a vendor name.
- Write plainly: say what happened and what to do next. Errors name the object by its name, not its id.

## Checks

`pnpm check:ui-discipline` (no literal copy in JSX), `tsc -b` (typed ids), and `apps/web/test/messages.test.ts` (sorted catalog, current mirror, plural forms, no duplicate ids).
