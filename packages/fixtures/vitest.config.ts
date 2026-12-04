import { configDefaults, defineConfig } from "vitest/config";

/** CPU-heavy suites that measure time or need many replications; they run alone (see root config). */
export const HEAVY = [
  "test/reference.test.ts",
  "test/performance.test.ts",
  // Every edit on every sample object, each with a short run (tools/action-matrix).
  "../../tools/action-matrix/test/matrix.test.ts",
  // Spawns a fresh CLI process (type-stripping its whole import graph) and reads it slowly.
  "../../apps/cli/test/pipe.test.ts",
  // Monte Carlo check of Holm's family-wise error rate: about a second of pure CPU.
  "../../packages/experiments/test/holm.test.ts",
  // Step-time budgets for thousands of walkers and vehicles.
  "../../packages/pedestrian/test/performance.test.ts",
  "../../packages/traffic/test/performance.test.ts",
  // Wall-clock budget (10 000 entities placed in under 8 ms): meaningless under parallel load.
  "../../apps/web/test/motion-budget.test.ts",
];

export default defineConfig({
  test: { name: "@torvel/fixtures", exclude: [...configDefaults.exclude, ...HEAVY] },
});
