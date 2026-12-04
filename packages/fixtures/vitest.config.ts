import { configDefaults, defineConfig } from "vitest/config";

/** CPU-heavy suites that measure time or need many replications; they run alone (see root config). */
export const HEAVY = [
  "test/reference.test.ts",
  "test/performance.test.ts",
  // Every edit on every sample object, each with a short run (tools/action-matrix).
  "../../tools/action-matrix/test/matrix.test.ts",
  // Start Node processes, each type-stripping its whole import graph: seconds under load.
  // scripts/check-test-config.ts fails when a test that starts one is missing here.
  "../../apps/cli/test/pipe.test.ts",
  "../../apps/cli/test/equivalence.test.ts",
  "../../apps/cli/test/mcp-stdio.test.ts",
  "../../apps/mcp/test/presence-e2e.test.ts",
  "../../apps/desktop/test/server-process.test.ts",
  "../../apps/desktop/test/quit-recovery.test.ts",
  "../../packages/persistence/test/recovery-kill.test.ts",
  "../../apps/cli/test/remote-worker.test.ts",
  // Monte Carlo check of Holm's family-wise error rate: about a second of pure CPU.
  "../../packages/experiments/test/holm.test.ts",
  // Step-time budgets for thousands of walkers and vehicles.
  "../../packages/pedestrian/test/performance.test.ts",
  "../../packages/traffic/test/performance.test.ts",
  // Wall-clock budget (10 000 entities placed in under 8 ms): meaningless under parallel load.
  "../../apps/web/test/motion-budget.test.ts",
  // Monte Carlo check of KN's probability of correct selection: 2000 selections.
  "../../packages/experiments/test/study-kn.test.ts",
  // Batch-means coverage on AR(1) processes: about 3 s of pure CPU.
  "../../packages/experiments/test/batch-means-coverage.test.ts",
  // Sobol' indices on Ishigami (24 576 evaluations, bootstrap) and the variance split.
  "../../packages/experiments/test/study-sensitivity.test.ts",
  // Optimize, calibrate, Monte Carlo and Morris studies against M/M/c answers: about 2 s.
  "../../packages/experiments/test/study-known.test.ts",
  "../../packages/experiments/test/study-cmaes-noisy.test.ts",
];

export default defineConfig({
  test: { name: "@torvel/fixtures", exclude: [...configDefaults.exclude, ...HEAVY] },
});
