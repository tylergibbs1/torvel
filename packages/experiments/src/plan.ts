import {
  BASELINE_ARM,
  type ExperimentDefinition,
  type Layout,
  type MetricRef,
  metricKey,
  type ParameterPatch,
  type Project,
  type RunManifest,
  type RunSettings,
  type ScenarioRef,
  type ValidationIssue,
} from "@torvel/contracts";
import type { EngineModel } from "@torvel/engine";
import { planRun, resolveRunSettings, scenarioName } from "@torvel/model";
import { deepFreeze } from "./freeze.ts";
import { expandGrid } from "./grid.ts";
import { checkMetricRefs } from "./metrics.ts";

export interface TrackedMetric {
  readonly key: string;
  readonly ref: MetricRef;
}

/**
 * What an arm was compiled from: documents and data only. A remote worker compiles the same
 * model from it (remote/), so nothing but the model document crosses to another machine.
 */
export interface ArmSource {
  readonly project: Project;
  readonly layout: Layout | null;
  readonly settings: RunSettings;
  readonly arm: ArmSpec;
}

export type ArmPlan =
  | {
      readonly ok: true;
      /** Deep-frozen: shared by every replication of the arm. */
      readonly engineModel: EngineModel;
      /** One object per arm: executors may cache by its identity. */
      readonly source: ArmSource;
      readonly manifest: RunManifest;
      readonly warnings: readonly ValidationIssue[];
    }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export interface PlannedArm {
  readonly id: ScenarioRef;
  readonly role: "baseline" | "candidate";
  readonly label: string;
  readonly scenario: ScenarioRef;
  readonly patches: readonly ParameterPatch[];
  readonly plan: ArmPlan;
}

export interface ExperimentPlan {
  readonly definition: ExperimentDefinition;
  readonly seeds: readonly number[];
  readonly horizon: number;
  readonly warmup: number;
  readonly metrics: readonly TrackedMetric[];
  /** WIP series buckets per replication, or null for none. */
  readonly wipBuckets: number | null;
  /** The baseline first, then explicit candidates, then grid candidates. */
  readonly arms: readonly PlannedArm[];
}

export type ExperimentPlanResult =
  | { readonly ok: true; readonly plan: ExperimentPlan }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

const issue = (code: ValidationIssue["code"], message: string): ValidationIssue => ({
  severity: "error",
  code,
  message,
});

/**
 * Resolves seeds and time settings, expands the grid and compiles every arm.
 * Problems with the experiment as a whole (unknown scenarios or metrics, bad
 * time settings) fail the plan; a candidate whose patched model is invalid
 * fails only that arm, so the other arms still run.
 */
export function planExperiment(
  project: Project,
  definition: ExperimentDefinition,
  layout?: Layout,
): ExperimentPlanResult {
  const settings: RunSettings = {
    horizon: definition.horizon,
    warmup: definition.warmup,
    replications: definition.replications,
    seedPolicy: definition.seedPolicy,
    trace: { kind: "off" },
  };
  const resolved = resolveRunSettings(settings);
  const metrics = trackedMetrics(definition);
  const candidates = [
    ...definition.candidates,
    ...(definition.grid === undefined ? [] : expandGrid(definition.grid)),
  ];
  const scenarioPatches = new Map(project.scenarios.map((s) => [s.id as string, s.patches]));
  const known = (ref: ScenarioRef) => ref === "baseline" || scenarioPatches.has(ref);

  const issues: ValidationIssue[] = [
    ...(resolved.ok ? [] : resolved.issues),
    ...checkMetricRefs(
      project.model,
      metrics.map((m) => m.ref),
    ),
  ];
  if (!known(definition.baseline)) {
    issues.push(issue("unknown_reference", `Baseline scenario "${definition.baseline}" not found`));
  }
  for (const c of candidates) {
    if (!known(c.scenario)) {
      issues.push(
        issue("unknown_reference", `Candidate "${c.id}" uses unknown scenario "${c.scenario}"`),
      );
    }
    if (c.patches.length > 0 && scenarioPatches.has(c.id)) {
      issues.push(
        issue(
          "duplicate_id",
          `Candidate "${c.id}" has patches, so its id names a derived scenario and must differ from the project scenario "${c.id}"; rename the candidate`,
        ),
      );
    }
  }
  if (!resolved.ok || issues.length > 0) return { ok: false, issues };

  const basePatches = (ref: ScenarioRef) =>
    ref === "baseline" ? [] : (scenarioPatches.get(ref) ?? []);
  const armPlan = (
    id: ScenarioRef,
    scenario: ScenarioRef,
    extra: readonly ParameterPatch[],
    label: string,
  ): ArmPlan => planArm(project, settings, layout, { id, scenario, patches: extra, label });

  // An arm that runs a scenario unchanged is that scenario, so it carries the scenario's name.
  const baseLabel = scenarioName(project, definition.baseline);
  const arms: PlannedArm[] = [
    {
      id: BASELINE_ARM,
      role: "baseline",
      label: baseLabel,
      scenario: definition.baseline,
      patches: basePatches(definition.baseline),
      plan: armPlan("baseline", definition.baseline, [], baseLabel),
    },
    ...candidates.map((c): PlannedArm => {
      const label = c.label ?? (c.patches.length === 0 ? scenarioName(project, c.scenario) : c.id);
      return {
        id: c.id,
        role: "candidate",
        label,
        scenario: c.scenario,
        patches: [...basePatches(c.scenario), ...c.patches],
        plan: armPlan(c.id, c.scenario, c.patches, label),
      };
    }),
  ];
  return {
    ok: true,
    plan: {
      definition,
      seeds: resolved.settings.seeds,
      horizon: resolved.settings.horizon,
      warmup: resolved.settings.warmup,
      metrics,
      wipBuckets: definition.wipSeries?.buckets ?? null,
      arms,
    },
  };
}

/** An arm to compile: `patches` go on top of `scenario`'s own patches. */
export interface ArmSpec {
  readonly id: ScenarioRef;
  readonly scenario: ScenarioRef;
  readonly patches: readonly ParameterPatch[];
  readonly label: string;
}

/**
 * Compiles one arm. With patches, `id` names a derived scenario (scenario's patches, then the
 * arm's), so it must not name a project scenario; the caller checks that.
 */
export function planArm(
  project: Project,
  settings: RunSettings,
  layout: Layout | undefined,
  arm: ArmSpec,
): ArmPlan {
  const base =
    arm.scenario === "baseline"
      ? []
      : (project.scenarios.find((s) => s.id === arm.scenario)?.patches ?? []);
  const derived =
    arm.patches.length > 0 && arm.id !== "baseline"
      ? {
          ...project,
          scenarios: [
            ...project.scenarios,
            { id: arm.id, name: arm.label, patches: [...base, ...arm.patches] },
          ],
        }
      : null;
  const planned = planRun(derived ?? project, {
    scenario: derived === null ? arm.scenario : arm.id,
    settings,
    ...(layout ? { layout } : {}),
  });
  if (!planned.ok) return { ok: false, issues: planned.issues };
  return {
    ok: true,
    engineModel: deepFreeze(planned.plan.engineModel),
    source: Object.freeze({ project, layout: layout ?? null, settings, arm: { ...arm } }),
    manifest: planned.plan.manifest,
    warnings: planned.plan.warnings,
  };
}

/** Objective, constraint and extra metrics, each once, in that order. */
function trackedMetrics(d: ExperimentDefinition): TrackedMetric[] {
  const out = new Map<string, MetricRef>();
  for (const ref of [
    ...d.objectives.map((o) => o.metric),
    ...d.constraints.map((c) => c.metric),
    ...d.metrics,
  ]) {
    const key = metricKey(ref);
    if (!out.has(key)) out.set(key, ref);
  }
  return [...out].map(([key, ref]) => ({ key, ref }));
}
