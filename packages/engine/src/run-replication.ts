import {
  type ErrorInfo,
  type ReplicationResult,
  type Trace,
  UnbuiltError,
} from "@unbuilt/contracts";
import type { EngineModel } from "./engine-model.ts";
import {
  type CancellationControl,
  createSimulation,
  type SimulationOptions,
} from "./simulation.ts";

export type ReplicationOutcome =
  | {
      readonly status: "completed" | "cancelled";
      readonly result: ReplicationResult;
      readonly trace: Trace | null;
    }
  | { readonly status: "failed"; readonly error: ErrorInfo };

/** Run one replication headless to the horizon. Never throws for model behavior. */
export function runReplication(
  model: EngineModel,
  options: SimulationOptions,
  control?: CancellationControl,
): ReplicationOutcome {
  try {
    const sim = createSimulation(model, options);
    const status = sim.runToHorizon(control);
    return { status, result: sim.results(status), trace: sim.trace() };
  } catch (err) {
    if (err instanceof UnbuiltError) return { status: "failed", error: err.toInfo() };
    throw err;
  }
}
