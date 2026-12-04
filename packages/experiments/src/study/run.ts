import {
  type Candidate,
  type ExperimentDefinition,
  type ExperimentResult,
  type Layout,
  type MetricRef,
  metricKey,
  type Project,
  type RunSettings,
  ScenarioId,
  type StudyDefinition,
  studyPoints,
  type ValidationIssue,
} from "@torvel/contracts";
import { resolveRunSettings } from "@torvel/model";
import { buildResult } from "../analyze.ts";
import type { ReplicationExecutor } from "../executor.ts";
import { checkMetricRefs } from "../metrics.ts";
import type { ExperimentPlan, TrackedMetric } from "../plan.ts";
import { calibrate } from "./calibrate-flow.ts";
import type { BaseContext, MethodOutcome, StudyContext } from "./context.ts";
import { monteCarlo, morris, sobol, sweep } from "./design-flows.ts";
import { optimize } from "./optimize-flow.ts";
import { precision } from "./precision-flow.ts";
import { PointRunner, seedOf } from "./runner.ts";

export interface StudyProgress {
  /** Replications settled so far. */
  readonly settled: number;
  /** The planned replications; adaptive methods (selection, precision) may run more. */
  readonly planned: number;
}

export interface StudyJob {
  readonly id: string;
  readonly planned: number;
  readonly result: Promise<ExperimentResult>;
  cancel(): void;
}

export type StartStudyResult =
  | { readonly ok: true; readonly job: StudyJob }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export interface StudyOptions {
  readonly project: Project;
  readonly layout?: Layout;
  readonly definition: StudyDefinition;
  readonly executor: ReplicationExecutor;
  readonly onProgress?: (p: StudyProgress) => void;
  readonly jobId?: string;
}

/** The method's own metrics (objective, constraints, targets) first, then `metrics`, each once. */
function studyMetrics(d: StudyDefinition): TrackedMetric[] {
  const m = d.method;
  const own: MetricRef[] =
    m.kind === "optimize"
      ? [m.objective.metric, ...m.constraints.map((c) => c.metric)]
      : m.kind === "calibrate"
        ? m.targets.map((t) => t.metric)
        : [];
  const out = new Map<string, MetricRef>();
  for (const ref of [...own, ...d.metrics])
    if (!out.has(metricKey(ref))) out.set(metricKey(ref), ref);
  return [...out].map(([key, ref]) => ({ key, ref }));
}

/** Replications a study plans before adaptive stages. */
function plannedRuns(d: StudyDefinition, points: number): number {
  if (d.method.kind === "precision")
    return (d.method.candidates.length + 1) * d.method.initialReplications;
  return (points + 1) * d.replications;
}

/**
 * Validates the study against the project and starts it in the background. The result is an
 * ordinary experiment result (baseline plus one arm per design point, all with common random
 * numbers) carrying the study's definition, analysis and statement.
 */
export function startStudy(options: StudyOptions): StartStudyResult {
  const { project, definition: d } = options;
  const settings: RunSettings = {
    horizon: d.horizon,
    warmup: d.warmup,
    replications: 1,
    seedPolicy: { kind: "sequential", baseSeed: d.baseSeed },
    trace: { kind: "off" },
  };
  const resolved = resolveRunSettings(settings);
  const metrics = studyMetrics(d);
  const issues: ValidationIssue[] = [
    ...(resolved.ok ? [] : resolved.issues),
    ...checkMetricRefs(
      project.model,
      metrics.map((m) => m.ref),
    ),
    ...factorIssues(project, d),
  ];
  if (!resolved.ok || issues.length > 0) return { ok: false, issues };
  const controller = new AbortController();
  const planned = plannedRuns(d, studyPoints(d.method, d.factors));
  const runner = new PointRunner({
    project,
    layout: options.layout,
    settings,
    horizon: resolved.settings.horizon,
    warmup: resolved.settings.warmup,
    scenario: d.scenario,
    baseSeed: d.baseSeed,
    metrics,
    executor: options.executor,
    signal: controller.signal,
    onReplication: (settled) => options.onProgress?.({ settled, planned }),
  });
  const ctx = { definition: d, runner, keys: metrics.map((m) => m.key) } as BaseContext;
  const result = (async () => {
    if (d.method.kind !== "precision") await runner.run([0], 0, d.replications);
    const outcome = await runMethod(ctx);
    return assemble(project, d, runner, metrics, resolved.settings, outcome);
  })();
  return {
    ok: true,
    job: {
      id: options.jobId ?? crypto.randomUUID(),
      planned,
      result,
      cancel: () => controller.abort(),
    },
  };
}

function runMethod(ctx: BaseContext): Promise<MethodOutcome> {
  switch (ctx.definition.method.kind) {
    case "sweep":
      return sweep(ctx as StudyContext<"sweep">);
    case "monteCarlo":
      return monteCarlo(ctx as StudyContext<"monteCarlo">);
    case "morris":
      return morris(ctx as StudyContext<"morris">);
    case "sobol":
      return sobol(ctx as StudyContext<"sobol">);
    case "optimize":
      return optimize(ctx as StudyContext<"optimize">);
    case "calibrate":
      return calibrate(ctx as StudyContext<"calibrate">);
    case "precision":
      return precision(ctx as StudyContext<"precision">);
  }
}

/** Factors must name objects in the model; checked once here rather than per failing point. */
function factorIssues(project: Project, d: StudyDefinition): ValidationIssue[] {
  const ids = new Set(project.model.objects.map((o) => o.id as string));
  const scenarios = new Set(["baseline", ...project.scenarios.map((s) => s.id as string)]);
  const issues: ValidationIssue[] = [];
  for (const f of d.factors) {
    if (!ids.has(f.objectId))
      issues.push({
        severity: "error",
        code: "unknown_reference",
        message: `Factor "${f.id}" names unknown object "${f.objectId}"`,
      });
  }
  if (!scenarios.has(d.scenario))
    issues.push({
      severity: "error",
      code: "unknown_reference",
      message: `Scenario "${d.scenario}" not found`,
    });
  if (d.method.kind === "precision") {
    for (const c of d.method.candidates) {
      if (!scenarios.has(c.scenario))
        issues.push({
          severity: "error",
          code: "unknown_reference",
          message: `Candidate "${c.id}" uses unknown scenario "${c.scenario}"`,
        });
      if (c.patches.length > 0 && scenarios.has(c.id))
        issues.push({
          severity: "error",
          code: "duplicate_id",
          message: `Candidate "${c.id}" has patches, so its id must differ from the project scenario "${c.id}"`,
        });
    }
  }
  return issues;
}

function assemble(
  project: Project,
  d: StudyDefinition,
  runner: PointRunner,
  metrics: readonly TrackedMetric[],
  resolved: { horizon: number; warmup: number },
  outcome: MethodOutcome,
): ExperimentResult {
  const depth = Math.max(1, runner.depth);
  const replications = d.method.kind === "precision" ? depth : d.replications;
  const candidates: Candidate[] = runner.arms.slice(1).map((a) => ({
    id: ScenarioId.parse(a.id),
    label: a.label,
    scenario: a.scenario,
    patches: a.patches.slice(scenarioPatchCount(project, a.scenario)),
  }));
  const definition: ExperimentDefinition = {
    name: d.name,
    ...(d.description === undefined ? {} : { description: d.description }),
    baseline: d.scenario,
    candidates,
    horizon: d.horizon,
    warmup: d.warmup,
    replications,
    seedPolicy: { kind: "sequential", baseSeed: d.baseSeed },
    objectives: d.method.kind === "optimize" ? [d.method.objective] : [],
    constraints: d.method.kind === "optimize" ? d.method.constraints : [],
    metrics: metrics.map((m) => m.ref),
  };
  const plan: ExperimentPlan = {
    definition,
    seeds: Array.from({ length: depth }, (_, i) => seedOf(d.baseSeed, i)),
    horizon: resolved.horizon,
    warmup: resolved.warmup,
    metrics,
    wipBuckets: null,
    arms: runner.arms,
  };
  const base = buildResult(plan, runner.records);
  const runs = runner.records.reduce(
    (n, recs) => n + recs.filter((r) => r !== undefined).length,
    0,
  );
  const points = runner.arms.length - 1;
  return {
    ...base,
    study: {
      definition: d,
      analysis: outcome.analysis,
      statement: `${outcome.statement} Budget: ${points} point${points === 1 ? "" : "s"} plus the baseline, ${runs} replication runs.`,
      budget: { points, runs },
      references: [...outcome.references],
    },
  };
}

/** Patches the scenario itself contributes, which a stored candidate must not repeat. */
function scenarioPatchCount(project: Project, scenario: string): number {
  return project.scenarios.find((s) => s.id === scenario)?.patches.length ?? 0;
}
