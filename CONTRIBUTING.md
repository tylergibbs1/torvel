# Contributing

Thanks for helping build Torvel. Run `corepack pnpm check` (Biome, the guards, `tsc -b` and the tests) before you open a pull request. It must pass.

## Clean room

Torvel aims to feel familiar to AnyLogic users without copying from AnyLogic or any other commercial simulation tool. Read [docs/CLEAN-ROOM.md](docs/CLEAN-ROOM.md) before you contribute. In short: work from public information, textbooks, general DES conventions and compatibly licensed open source. Never copy vendor code, help text, icons, screenshots, sample models or file formats, and use vendor names only to describe familiarity. AI coding agents follow the same rules ([CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md)).

## Pull request checklist

Copy this into your pull request description:

```md
- [ ] `corepack pnpm check` passes
- [ ] Provenance: everything in this change is our own work, or comes from a permitted source in docs/CLEAN-ROOM.md. Nothing was copied, paraphrased or recalled from a commercial simulation tool's code, help text, tooltips, icons, screenshots, sample models or file formats.
- [ ] New assets, samples or vendored files have a provenance entry (in `provenance.pending/<topic>.json`), and third-party ones have a `THIRD-PARTY-NOTICES.md` section with licence and source URL
- [ ] No vendor name appears in UI text, identifiers, file names, profiles or commands
      Changes a default: no
      Test change: none
```

Fill in the last two lines; they are required:

- `Changes a default: no`, or `yes — <what>, old behaviour kept by <how>`. A default that changes simulation results (a queue discipline, a tie-break, the warm-up convention, how seeds are derived) changes the numbers of every saved project. Bump `PROJECT_SCHEMA_VERSION` and add the old value to `PROJECT_RESULT_DEFAULTS` in `packages/persistence/src/migrations.ts`, so projects saved before the change keep their results. `packages/persistence/test/result-defaults.test.ts` fails when a project-schema default changes without that.
- `Test change: none`, or `Test change: <which expectation, and why the new numbers are right>`. Needed whenever the samples' golden runs (`packages/fixtures/test/golden/`) or another recorded expectation change.

## Shared lists: add pending files, not edits

Several people and agents change Torvel at once, and a few sorted lists would conflict in every change. Add to them through a pending file of your own instead:

- UI strings: `apps/web/src/locales/pending/<topic>.json`, then `corepack pnpm gen:messages`. The typed catalog sees them at once.
- Provenance entries: `provenance.pending/<topic>.json`, the same shape as `provenance.json`. `pnpm check:clean-room` reads both.

An id or entry defined in two places fails the check. A maintainer runs `corepack pnpm fold:pending` on main to fold pending files into the sorted lists. `THIRD-PARTY-DEPENDENCIES.md` is generated (`corepack pnpm gen:notices`); never edit it by hand.

## Tests

A bug fix starts with a test that fails because of the bug, and a regression test goes into its area's existing test file, not a new file per bug. A test or scenario marked pending must fail once it passes, so the mark is removed with the fix. More in `.agents/skills/torvel-tests/SKILL.md`.
