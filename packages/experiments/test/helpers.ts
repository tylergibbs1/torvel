import {
  ExperimentDefinition,
  type ExperimentDefinitionInput,
  type ExperimentResult,
} from "@unbuilt/contracts";
import { loadSample } from "@unbuilt/fixtures";
import { type ReplicationExecutor, startExperiment } from "../src/index.ts";

export const productionLine = () => loadSample("production-line").project;

export const THROUGHPUT = { scope: "system", metric: "throughputPerHour" } as const;
export const CYCLE_TIME = {
  scope: "entityType",
  entityTypeId: "part",
  metric: "cycleTimeMean",
} as const;
export const ASSEMBLY_UTIL = {
  scope: "object",
  objectId: "proc_assembly",
  metric: "utilizationCalendar",
} as const;

/** Production-line experiment: two project scenarios plus a patched candidate. */
export function lineDefinition(
  overrides: Partial<ExperimentDefinitionInput> = {},
): ExperimentDefinition {
  return ExperimentDefinition.parse({
    name: "Production line capacity",
    horizon: { value: 48, unit: "h" },
    warmup: { value: 8, unit: "h" },
    replications: 4,
    candidates: [
      { id: "assembly_three_stations", scenario: "assembly_three_stations" },
      { id: "faster_repair", scenario: "faster_repair" },
      {
        id: "faster_inspection",
        label: "Faster inspection, more operators",
        scenario: "faster_repair",
        patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }],
      },
    ],
    objectives: [
      { metric: THROUGHPUT, direction: "maximize" },
      { metric: CYCLE_TIME, direction: "minimize" },
    ],
    constraints: [{ metric: ASSEMBLY_UTIL, op: "<=", threshold: 0.95 }],
    ...overrides,
  } satisfies ExperimentDefinitionInput);
}

/** Starts an experiment that must plan successfully and waits for its result. */
export async function run(
  definition: ExperimentDefinition,
  executor: ReplicationExecutor,
): Promise<ExperimentResult> {
  const started = startExperiment({ project: productionLine(), definition, executor });
  if (!started.ok) throw new Error(JSON.stringify(started.issues));
  return started.job.result;
}

/**
 * Wraps an executor so a test can await the moment it has `count` replications
 * in flight, instead of sleeping and hoping the work has started.
 */
export function withInFlight(
  executor: ReplicationExecutor,
  count = executor.concurrency,
): { readonly executor: ReplicationExecutor; readonly inFlight: Promise<void> } {
  let started = 0;
  let reached: () => void = () => {};
  const inFlight = new Promise<void>((resolve) => {
    reached = resolve;
  });
  return {
    inFlight,
    executor: {
      concurrency: executor.concurrency,
      run: (task, signal) => {
        if (++started === count) reached();
        return executor.run(task, signal);
      },
      close: () => executor.close(),
    },
  };
}
