import {
  type Layout,
  PROJECT_SCHEMA_VERSION,
  type Project,
  RNG_ALGORITHM,
  type RunManifest,
  type RunSettings,
  type RunStatus,
  type ScenarioRef,
  type ValidationIssue,
} from "@torvel/contracts";
import {
  type CancellationControl,
  ENGINE_VERSION,
  type EngineModel,
  METRIC_DEFINITIONS,
  type ReplicationOutcome,
  runReplication,
} from "@torvel/engine";
import { compile } from "./compile.ts";
import { type ResolvedRunSettings, resolveRunSettings } from "./run-settings.ts";

/** Everything needed to execute (or re-execute) a run, plus its manifest. */
export interface RunPlan {
  readonly engineModel: EngineModel;
  readonly settings: ResolvedRunSettings;
  readonly manifest: RunManifest;
  readonly warnings: readonly ValidationIssue[];
}

export type PlanResult =
  | { readonly ok: true; readonly plan: RunPlan }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export function planRun(
  project: Project,
  options: { scenario?: ScenarioRef; settings?: RunSettings; layout?: Layout } = {},
): PlanResult {
  const scenario = options.scenario ?? "baseline";
  const runSettings = options.settings ?? project.runSettings;
  const compiled = compile(project, {
    scenario,
    ...(options.layout ? { layout: options.layout } : {}),
  });
  const resolved = resolveRunSettings(runSettings);
  if (!compiled.ok || !resolved.ok) {
    return {
      ok: false,
      issues: [...(compiled.ok ? [] : compiled.issues), ...(resolved.ok ? [] : resolved.issues)],
    };
  }
  return {
    ok: true,
    plan: {
      engineModel: compiled.engineModel,
      settings: resolved.settings,
      warnings: compiled.warnings,
      manifest: {
        manifestVersion: 1,
        projectSchemaVersion: PROJECT_SCHEMA_VERSION,
        engineVersion: ENGINE_VERSION,
        rngAlgorithm: RNG_ALGORITHM,
        tickMs: 1,
        modelHash: compiled.modelHash,
        scenario,
        patches:
          scenario === "baseline"
            ? []
            : [...(project.scenarios.find((s) => s.id === scenario)?.patches ?? [])],
        settings: runSettings,
        seeds: [...resolved.settings.seeds],
        status: "queued",
        metricDefinitions: [...METRIC_DEFINITIONS],
      },
    },
  };
}

export interface RunOutput {
  readonly manifest: RunManifest;
  readonly outcomes: readonly ReplicationOutcome[];
}

/** Runs every replication of a plan in order, stopping early on cancellation or failure. */
export function executeRun(plan: RunPlan, control?: CancellationControl): RunOutput {
  const { horizon, warmup, seeds, traceLimit } = plan.settings;
  const outcomes: ReplicationOutcome[] = [];
  let status: RunStatus = "completed";
  for (const [replication, seed] of seeds.entries()) {
    if (control?.isCancelled()) {
      status = "cancelled";
      break;
    }
    const outcome = runReplication(
      plan.engineModel,
      { seed, horizon, warmup, replication, ...(traceLimit === null ? {} : { traceLimit }) },
      control,
    );
    outcomes.push(outcome);
    if (outcome.status !== "completed") {
      status = outcome.status;
      break;
    }
  }
  return { manifest: { ...plan.manifest, status }, outcomes };
}
