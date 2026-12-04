import { fileURLToPath } from "node:url";
import type { TestUserConfig } from "vitest/node";

/**
 * The fake-timer switch, prepared but off: TORVEL_FAKE_TIMERS=1 fakes these clocks in every test
 * (the list t3code runs with). docs/audits/fake-timers.md lists the tests that break today.
 */
const FAKE_TIMERS_TO_FAKE = [
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "setImmediate",
  "clearImmediate",
  "Date",
  "performance",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "requestIdleCallback",
  "cancelIdleCallback",
] as const;

/**
 * Test options every Vitest project shares. vitest.config.ts gives them to every project: inline
 * ones inherit the root config, and ones that extend a package's own config (apps/web,
 * packages/fixtures) get them spread in. scripts/check-test-config.ts fails if a resolved project
 * drifts from them or if the fake-timer switch stops working.
 */
export const sharedTest = {
  // Flaky tests are fixed, not retried.
  retry: 0,
  // A stray `.only` fails CI instead of silently skipping the rest of the suite.
  allowOnly: !process.env.CI,
  ...fakeTimersFromEnv(),
} satisfies TestUserConfig;

function fakeTimersFromEnv(): Pick<TestUserConfig, "fakeTimers" | "setupFiles"> {
  if (process.env.TORVEL_FAKE_TIMERS !== "1") return {};
  return {
    fakeTimers: { toFake: [...FAKE_TIMERS_TO_FAKE] },
    setupFiles: [fileURLToPath(new URL("./scripts/vitest/fake-timers.setup.ts", import.meta.url))],
  };
}
