import type {
  ExperimentDefinitionInput,
  ExperimentResult,
  MetricRef,
  ObjectId,
  Project,
} from "@torvel/contracts";
import {
  BASELINE_ARM,
  metricKey,
  STATE_FRACTION_METRICS,
  STATION_STATES,
  type StationState,
  type WipBand,
} from "@torvel/contracts";
import type {
  ExperimentCounts,
  ExperimentDefinition,
  ExperimentResults,
  KpiDefinition,
  KpiKey,
  ObjectiveKey,
  ProjectSummary,
  ResultsProvenance,
  RunSettings,
  RunSettingsFields,
  ScenarioResult,
  UtilState,
} from "../types.ts";
import { OBJECTIVE_KEYS, UTIL_STATES } from "../types.ts";

/** The comparison the Experiments view starts with: baseline against every scenario, project settings. */
export function defaultExperiment(project: Project, summary: ProjectSummary): ExperimentDefinition {
  const s = project.runSettings;
  return {
    id: "exp_compare",
    name: "Compare scenarios",
    kind: "compare",
    baseline: "baseline",
    candidates: summary.scenarios.filter((x) => x.id !== "baseline").map((x) => x.id),
    replications: s.replications,
    horizon: s.horizon,
    warmup: s.warmup,
    seedPolicy: "common",
    baseSeed:
      s.seedPolicy.kind === "sequential" ? s.seedPolicy.baseSeed : (s.seedPolicy.seeds[0] ?? 1),
    objectives: { throughput: "maximize" },
  };
}

const processors = (project: Project) =>
  project.model.objects.filter((o) => o.kind === "processor");

/** Engine state behind each utilization band; waiting for resources reads as starved. */
const STATE_METRICS: Readonly<Record<UtilState, readonly StationState[]>> = {
  busy: ["busy"],
  blocked: ["blocked"],
  starved: ["starved", "waitingResource"],
  down: ["down"],
  offShift: ["offShift"],
  setup: ["setup"],
};

/** WIP buckets per replication: half-hour steps over a shift, bounded by the server's limit. */
const WIP_BUCKETS = 48;

/** The engine metric behind each KPI that can be an objective. */
function objectiveMetric(key: ObjectiveKey, project: Project): MetricRef | null {
  switch (key) {
    case "throughput":
      return { scope: "system", metric: "throughputPerHour" };
    case "wip":
      return { scope: "system", metric: "wipMean" };
    case "cycleTime": {
      const type = project.model.entityTypes[0];
      return type ? { scope: "entityType", entityTypeId: type.id, metric: "cycleTimeMean" } : null;
    }
  }
}

/** Metrics the results view needs, read from every replication. */
function metricsFor(project: Project): MetricRef[] {
  return [
    { scope: "system", metric: "throughputPerHour" },
    { scope: "system", metric: "wipMean" },
    ...project.model.entityTypes.map(
      (t): MetricRef => ({ scope: "entityType", entityTypeId: t.id, metric: "cycleTimeMean" }),
    ),
    ...processors(project).flatMap((p): MetricRef[] => [
      { scope: "object", objectId: p.id, metric: "utilizationCalendar" },
      ...STATION_STATES.map(
        (st): MetricRef => ({
          scope: "object",
          objectId: p.id,
          metric: STATE_FRACTION_METRICS[st],
        }),
      ),
    ]),
  ];
}

/**
 * The server's experiment definition. Arms always share one seed list on the
 * server (common random numbers), so "independent" runs the same way.
 */
export function toServerDefinition(
  def: ExperimentDefinition,
  project: Project,
): ExperimentDefinitionInput {
  const objectives = OBJECTIVE_KEYS.flatMap((key) => {
    const direction = def.objectives[key];
    const metric = objectiveMetric(key, project);
    return direction === undefined || metric === null ? [] : [{ metric, direction }];
  });
  return {
    name: def.name,
    baseline: def.baseline,
    candidates: def.candidates.map((id) => ({ id, scenario: id })),
    horizon: def.horizon,
    warmup: def.warmup,
    replications: def.replications,
    seedPolicy: { kind: "sequential", baseSeed: def.baseSeed },
    objectives,
    metrics: metricsFor(project),
    wipSeries: { buckets: WIP_BUCKETS },
  };
}

/** What progress and results need of a definition: its arms and replications per arm. */
export type ExperimentArms = Pick<
  ExperimentDefinition,
  "id" | "baseline" | "candidates" | "replications"
>;

/**
 * The arms of an experiment the editor did not start, read off its job: the server lists the
 * baseline first, then each candidate, and every arm runs the same number of replications.
 */
export function armsOfJob(job: {
  readonly scenarios: readonly string[];
  readonly progress: { readonly total: number };
  readonly experiment: { readonly experimentId: string };
}): ExperimentArms {
  const [baseline = "baseline", ...candidates] = job.scenarios;
  return {
    id: job.experiment.experimentId,
    baseline,
    candidates,
    replications: Math.max(1, Math.round(job.progress.total / Math.max(1, job.scenarios.length))),
  };
}

const ran = (s: RunSettingsFields): RunSettings => s as RunSettings;

/** What the editor's own experiment runs with: the definition it sends (sequential seeds). */
export function settingsOfDefinition(def: ExperimentDefinition): RunSettings {
  return ran({
    scenarios: [def.baseline, ...def.candidates],
    replications: def.replications,
    horizon: def.horizon,
    warmup: def.warmup,
    seeds: Array.from({ length: def.replications }, (_, i) => def.baseSeed + i),
  });
}

/** What an experiment someone else started runs with, as its job reports it. */
export function settingsOfJob(job: {
  readonly scenarios: readonly string[];
  readonly experiment: {
    readonly settings: Pick<RunSettings, "replications" | "horizon" | "warmup" | "seeds">;
  };
}): RunSettings {
  const { replications, horizon, warmup, seeds } = job.experiment.settings;
  return ran({ scenarios: [...job.scenarios], replications, horizon, warmup, seeds });
}

/** What a stored experiment ran with, from its result's own definition. */
function settingsOfResult(result: ExperimentResult): RunSettings {
  const { replications, horizon, warmup } = result.definition;
  return ran({
    scenarios: result.arms.map((a) => a.id),
    replications,
    horizon,
    warmup,
    seeds: result.seeds,
  });
}

/** Counts before the server has reported anything: every arm at 0. */
export function emptyCounts(def: ExperimentArms): ExperimentCounts {
  const arms = [def.baseline, ...def.candidates].map((scenario) => ({
    scenario,
    done: 0,
    total: def.replications,
  }));
  return { arms, completed: 0, total: arms.length * def.replications };
}

/**
 * Replication counts exactly as the server's job reports them: per arm, completed replications
 * only (cancelled or failed ones never count). Arms the server has not reported read 0. The
 * server names arms by arm id: the baseline arm is BASELINE_ARM whatever scenario it runs.
 */
export function countsFromJob(
  def: ExperimentArms,
  progress: { readonly arms: readonly { arm: string; completed: number; total: number }[] },
): ExperimentCounts {
  const reported = new Map(progress.arms.map((a) => [a.arm, a]));
  const armIds = [BASELINE_ARM, ...def.candidates];
  const arms = emptyCounts(def).arms.map((a, i) => {
    const r = reported.get(armIds[i] ?? a.scenario);
    return r === undefined ? a : { scenario: a.scenario, done: r.completed, total: r.total };
  });
  return {
    arms,
    completed: arms.reduce((n, a) => n + a.done, 0),
    total: arms.reduce((n, a) => n + a.total, 0),
  };
}

type KpiText = Omit<KpiDefinition, "objective">;

const KPIS: readonly KpiText[] = [
  {
    key: "throughput",
    label: "Throughput",
    unit: "/h",
    domain: "nonNegative",
    decimals: 1,
    definition: "Completed entities after warm-up divided by the measurement window.",
  },
  {
    key: "cycleTime",
    label: "Mean cycle time",
    unit: "min",
    domain: "nonNegative",
    decimals: 1,
    definition: "Mean time from creation to completion of entities completed in the window.",
  },
  {
    key: "wip",
    label: "Mean WIP",
    unit: "entities",
    domain: "nonNegative",
    decimals: 1,
    definition: "Time-weighted mean number of entities in the system over the window.",
  },
  {
    key: "utilization",
    label: "Mean station utilization",
    unit: "%",
    domain: "nonNegative",
    decimals: 1,
    definition: "Busy slot-time ÷ (slots × window), averaged over all stations.",
  },
];

/** Each KPI with the objective the experiment declared for it, read back from the server's record. */
function kpisOf(result: ExperimentResult, project: Project): KpiDefinition[] {
  const declared = new Map(
    result.definition.objectives.map((o) => [metricKey(o.metric), o.direction]),
  );
  return KPIS.map((k): KpiDefinition => {
    const key = OBJECTIVE_KEYS.find((x) => x === k.key);
    const metric = key === undefined ? null : objectiveMetric(key, project);
    const objective = metric === null ? undefined : declared.get(metricKey(metric));
    return objective === undefined ? { ...k, objective: null } : { ...k, objective };
  });
}

const mean = (xs: readonly number[]) =>
  xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

/** The arm's WIP band in hours of model time; empty when the server recorded none. */
function wipSeriesOf(band: WipBand | null): ScenarioResult["wipSeries"] {
  if (band === null) return [];
  return band.points.flatMap((p, i) => {
    if (p.kind === "empty") return [];
    const t = (band.startSeconds + (i + 0.5) * band.bucketSeconds) / 3600;
    const half = p.kind === "interval" ? p.ci.halfWidth : 0;
    return [{ t, mean: p.mean, lo: p.mean - half, hi: p.mean + half }];
  });
}

/** The results view's shape, from the server's experiment result and the model it ran on. */
export function toExperimentResults(
  def: ExperimentArms,
  result: ExperimentResult,
  project: Project,
  provenance: ResultsProvenance,
): ExperimentResults {
  const stations = processors(project);
  const types = project.model.entityTypes;
  const common = commonReplications(result);
  const scenarios: ScenarioResult[] = result.arms.map((arm) => {
    const reps = common.flatMap((i) => {
      const r = arm.replications[i];
      return r?.status === "completed" ? [r] : [];
    });
    const value = (key: string) => reps.map((r) => r.values[key] ?? null);
    const nums = (xs: readonly (number | null)[]) => xs.map((x) => x ?? Number.NaN);
    const present = (xs: readonly (number | null)[]) =>
      xs.filter((x): x is number => typeof x === "number");
    const cycle = reps.map((r) => {
      const v = types
        .map(
          (t) =>
            r.values[
              metricKey({ scope: "entityType", entityTypeId: t.id, metric: "cycleTimeMean" })
            ],
        )
        .find((x): x is number => typeof x === "number");
      return v === undefined ? Number.NaN : v / 60;
    });
    const util = (id: ObjectId) =>
      value(metricKey({ scope: "object", objectId: id, metric: "utilizationCalendar" }));
    const meanUtil = reps.map((_, i) => {
      const xs = present(stations.map((p) => util(p.id)[i] ?? null));
      return xs.length > 0 ? mean(xs) * 100 : Number.NaN;
    });
    const stateShare = (id: ObjectId, band: UtilState) =>
      STATE_METRICS[band].reduce(
        (sum, st) =>
          sum +
          mean(
            present(
              value(
                metricKey({ scope: "object", objectId: id, metric: STATE_FRACTION_METRICS[st] }),
              ),
            ),
          ),
        0,
      );
    const values: Record<KpiKey, readonly number[]> = {
      throughput: nums(value("system.throughputPerHour")),
      cycleTime: cycle,
      wip: nums(value("system.wipMean")),
      utilization: meanUtil,
    };
    return {
      scenario: arm.id,
      name: arm.label,
      values,
      busyByBlock: Object.fromEntries(
        stations.map((p) => [
          p.id,
          nums(
            value(
              metricKey({ scope: "object", objectId: p.id, metric: STATE_FRACTION_METRICS.busy }),
            ),
          ),
        ]),
      ),
      utilizationByBlock: stations.map((p) => {
        const shares = Object.fromEntries(
          UTIL_STATES.map((band) => [band, stateShare(p.id, band)]),
        ) as Record<UtilState, number>;
        return { block: p.name, ...shares };
      }),
      wipSeries: wipSeriesOf(arm.wipSeries),
      feasibility: arm.feasibility.status,
    };
  });
  return {
    experiment: def.id,
    kpis: kpisOf(result, project),
    scenarios,
    replications: common.length,
    seeds: common.map((i) => result.seeds[i] ?? 0),
    settings: settingsOfResult(result),
    provenance,
    partial:
      common.length < def.replications
        ? { completed: common.length, planned: def.replications }
        : null,
    study: result.study ?? null,
  };
}

/**
 * Replication indices that completed in every arm. Arms share seeds, so only these pair: a
 * cancelled or failed replication in any arm drops that seed from every comparison.
 */
export function commonReplications(result: ExperimentResult): number[] {
  return result.seeds.flatMap((_, i) =>
    result.arms.every((a) => a.replications[i]?.status === "completed") ? [i] : [],
  );
}
