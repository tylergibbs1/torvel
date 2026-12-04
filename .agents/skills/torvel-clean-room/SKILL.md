---
name: torvel-clean-room
description: Use before adding UI text, block labels, icons, samples, assets, shortcuts, importers or dependencies, or when reading another simulation tool's code or docs.
---

# Clean room

The binding policy is `docs/CLEAN-ROOM.md`. This is the working checklist.

## Before you write

- Sources you may use: public product pages (to learn a feature exists), textbooks and papers, general DES conventions, permissively licensed open source (with attribution), and behaviour you observed and wrote down in your own words.
- Never copy or recall a commercial simulation tool's code, help text, tooltips, icons, screenshots, example models or file formats. Never install, drive or scrape one.
- Copyleft (GPL, LGPL, AGPL) simulation code: you may run it as a separate program for reference numbers, but do not read its source.
- Vendor names are nominative only. Never put one in a UI string, identifier, file name, profile or command.

## When you add something

- A block label: record its basis (precedent or maintainer decision) in `packages/contracts/src/object-labels.ts`. A label without one is a type error.
- An asset, sample or vendored file: add a provenance entry in its own `provenance.pending/<topic>.json`; original entries name their `licence`. Third-party material also needs a `THIRD-PARTY-NOTICES.md` section.
- An npm dependency: `pnpm check:licences` refuses copyleft and undeclared licences. Then run `pnpm gen:notices` so `THIRD-PARTY-DEPENDENCIES.md` lists it.

## Checks

- `pnpm check:clean-room` (trademarks, provenance, formats, NOTICE, pending duplicates; self-tests with probes).
- `pnpm check:licences` (dependency licences and the generated notices).
- Never widen an allowlist without a reason line. If you suspect copied material, stop and follow "Suspected contamination" in `docs/CLEAN-ROOM.md`.
