# Fake timers in every test

The switch is ready but off. `TORVEL_FAKE_TIMERS=1` makes `vitest.shared.ts` fake these clocks in every project (the list t3code runs with): `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `setImmediate`, `clearImmediate`, `Date`, `performance`, `requestAnimationFrame`, `cancelAnimationFrame`, `requestIdleCallback` and `cancelIdleCallback`. `scripts/vitest/fake-timers.setup.ts` calls `vi.useFakeTimers()` before each test and `vi.useRealTimers()` after it. `pnpm check:test-config` proves the switch still works while it is off.

Run it with:

```sh
TORVEL_FAKE_TIMERS=1 pnpm test
```

## What breaks today (2026-12-03)

The baseline is a run without the flag taken right after the flagged run. 58 tests fail only with fake timers: 65 failed with the flag on and 25 without it, out of about 2,200. Other agents were editing source during both runs. The two failures listed last come from those edits, not from the clocks.

Almost every break has one cause. Production code yields to the event loop or waits through a timer, and a test on fake clocks never moves that timer forward. Before the switch lands, each cause needs a clock the test can drive (an injected `Clock`/`yield` seam, or `vi.advanceTimersByTimeAsync` in the few tests that own the timing). Raising timeouts or making exceptions in the setup file does not fix it.

### 1. The job runner yields with `setImmediate`

`packages/commands/src/runner.ts` (`yieldToEventLoop`) and `packages/experiments/src/executor.ts` (`setTimeout(resolve, 0)` between replications) never resume, so every batch run and experiment hangs until the test times out.

- `packages/commands/test/runs.test.ts`: runs a batch job; is deterministic for the same seeds; cancels a batch job between replications; compares runs with paired differences; exports csv, json and html; runs an experiment and exports it; records the revision and model; saves, reopens, stores runs and recovers autosaved work (8)
- `packages/commands/test/checks.test.ts`: all four `expect` cases on `simulation.start` and `experiment.run` (4)
- `packages/commands/test/agent-surface.test.ts`: `results.get` concise; concise experiment results; `results.list` pagination (3)
- `packages/experiments/test/orchestrator.test.ts`: the six `startExperiment (in-process)` cases and the CSV export (7)
- `packages/experiments/test/series.test.ts`: state fractions; WIP band (2)
- `packages/experiments/test/thread-executor.test.ts`: replaces workers terminated after cancellation (the `terminateAfterMs` timer, 1)
- Everything built on those jobs breaks the same way: `apps/cli/test/cli.test.ts` (3: duration flags, comparisons, scripts with references), `apps/cli/test/equivalence.test.ts` (1), `apps/mcp/test/agent-ux.test.ts` (3: concise results, progress and cancel, waited job; `apps/mcp/src/calls.ts` also polls with `setTimeout(POLL_MS)`), `apps/mcp/test/presence-e2e.test.ts` (1, which also needs the approval expiry timer in `approvals.ts`), `apps/mcp/test/skills.test.ts` (4 worked examples), `tools/agent-evals/test/tasks.test.ts` (7 tasks) and `tools/action-matrix/test/matrix.test.ts` (1).

### 2. Real server and socket tests on real time

`apps/web/src/data/server/client.ts` (request timeouts and the reconnect `retryTimer`), `probe.ts` and `server-source.ts` (the frame clock runs on `requestAnimationFrame`/`performance`) wait on timers, while the server they talk to runs in the same process on fake time.

- `apps/web/test/server/client.test.ts`: never opens with a wrong token; reconnects when the server returns (2)
- `apps/web/test/server/server-source.test.ts`: the seven "against a real server" cases (frames advance with the animation clock, plays to the horizon, streams history and seeks, runs an experiment, reports finished replications on cancel, cancels while starting, runs experiments on the editor's model)

These are integration tests by design. They should opt out with `vi.useRealTimers()` in their `beforeEach` and a comment saying why, and the client's own timeouts should get a unit test on fake time.

### 3. `Date` frozen at the start of the test

- `packages/persistence/test/project-dir.test.ts`: "recovery store offers a copy only when it is newer than the saved project". `recovery.ts` stamps `savedAt` with `new Date()`, and the comparison with the project file's mtime fails when the clock does not move. The store should take a `now` the test controls, as `newRunId(now)` already does.
- `packages/commands/test/presence.test.ts`: "workspace.get is null until the GUI publishes" reads an `updatedAt` stamped from the frozen clock.

### 4. Not caused by fake timers (concurrent edits during the run)

- `apps/cli/test/mcp-stdio.test.ts`: "starts, lists tools and honours --allow" (tool count)
- `apps/mcp/test/agent-ux.test.ts`: "offer workflow prompts that name real tools" (`find_bottleneck` prompt text)

Rerun these with and without the flag once the current wave lands. They should pass both ways.

## Landing order

1. Add a clock/yield seam to the runner and the experiment executor (cause 1). That fixes about 45 of the 58.
2. Give the recovery store and presence an injected `now` (cause 3).
3. Opt the real-server suites out explicitly (cause 2).
4. Set `fakeTimers` and the setup file unconditionally in `vitest.shared.ts`, then remove the flag and update the fake-timer probe in `scripts/check-test-config.ts`.
