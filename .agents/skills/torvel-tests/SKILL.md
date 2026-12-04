---
name: torvel-tests
description: Use when fixing a bug, writing or changing tests, or adding a check to pnpm check.
---

# Tests

## Fixing a bug

1. Write a test that fails because of the bug, and watch it fail.
2. Fix the bug.
3. Fix the root cause: change a type, a schema, a check or an API so the same class of bug cannot be written again. "I wrote it wrong" is not a root cause.

## Where tests go

- Test at module boundaries: a command through the registry, a tool through the MCP server, a component through its props. Avoid tests that reach into internals.
- A regression test goes into its area's existing test file, next to the related cases. Do not create a file per bug.
- A test that is hard to write usually means the interface needs work, not a cleverer test.
- Waiting: no `setTimeout` sleeps in tests (a lint guard bans them); wait on the event or poll with a deadline.

## Ratchets and probes

- Lists of known exceptions may only shrink. An allowlist entry that matches nothing fails its check (clean-room, licences, agents).
- Every check script plants probes that it must report before it scans the tree, so a broken check cannot pass silently. Add a probe when you add a rule.
- Scenarios in `tools/scenarios/scenarios/` open a sample, send commands through the registry as the GUI or an agent, and check each reply; `tools/scenarios/src/scenario.ts` defines the format. A scenario for behaviour that is not there yet goes in `tools/scenarios/pending.json` with the reason. That list may only shrink: a new entry fails against the committed file, and a pending scenario that passes fails until its entry is removed.

## Running

- `pnpm test` runs every vitest project; `pnpm check` runs Biome, the guards, `tsc -b` and the tests. It must pass before a change is done.
- `pnpm check:lint-guards` proves the lint bans fire in every package.
