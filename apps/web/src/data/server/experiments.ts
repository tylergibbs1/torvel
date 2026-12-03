import type {
  ExperimentDefinitionInput,
  ExperimentResult,
  MetricRef,
  ObjectId,
  Project,
} from "@unbuilt/contracts";
import {
  metricKey,
  STATE_FRACTION_METRICS,
  STATION_STATES,
  type StationState,
  type WipBand,
} from "@unbuilt/contracts";
import type {
  ExperimentDefinition,
  ExperimentProgress,
  ExperimentResults,
  KpiDefinition,
  KpiKey,
  ObjectiveKey,
  ProjectSummary,
  ScenarioResult,
  UtilState,
} from "../types.ts";
import { OBJECTIVE_KEYS, UTIL_STATES } from "../types.ts";

/** The comparison the Experiments view starts with: baseline against every scenario, project settings. */
export function defaultExperiment(project: Project, summary: ProjectSummary): ExperimentDefinition {
  const s = project.runSettings;
  return {
    id: "exp_compare",
    name: "Compare Runs",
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

const WORKERS = 6;

/** Per-replication progress from the job's completed/total count (arms in order, replications within). */
export function progressOf(
  def: ExperimentDefinition,
  completed: number,
  status: ExperimentProgress["status"],
): ExperimentProgress {
  const arms = [def.baseline, ...def.candidates];
  const replications = arms.flatMap((scenario, a) =>
    Array.from({ length: def.replications }, (_, replication) => {
      const index = a * def.replications + replication;
      const done = index < completed || status === "completed";
      const running = !done && status === "running" && index < completed + WORKERS;
      return {
        scenario,
        replication,
        progress: done ? 1 : 0,
        status: done ? ("done" as const) : running ? ("running" as const) : ("queued" as const),
      };
    }),
  );
  return { status, replications };
}

type KpiText = Omit<KpiDefinition, "objective">;

const KPIS: readonly KpiText[] = [
  {
    key: "throughput",
    label: "Throughput",
    unit: "/h",
    decimals: 1,
    definition: "Completed entities after warm-up divided by the measurement window.",
  },
  {
    key: "cycleTime",
    label: "Mean cycle time",
    unit: "min",
    decimals: 1,
    definition: "Mean time from creation to completion of entities completed in the window.",
  },
  {
    key: "wip",
    label: "Mean WIP",
    unit: "",
    decimals: 1,
    definition: "Time-weighted mean number of entities in the system over the window.",
  },
  {
    key: "utilization",
    label: "Mean station utilization",
    unit: "%",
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
  def: ExperimentDefinition,
  result: ExperimentResult,
  project: Project,
  revision: number | null,
): ExperimentResults {
  const stations = processors(project);
  const types = project.model.entityTypes;
  const scenarios: ScenarioResult[] = result.arms.map((arm) => {
    const reps = arm.replications.flatMap((r) => (r.status === "completed" ? [r] : []));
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
      values,
      utilizationByBlock: stations.map((p) => {
        const shares = Object.fromEntries(
          UTIL_STATES.map((band) => [band, stateShare(p.id, band)]),
        ) as Record<UtilState, number>;
        return { block: p.name, ...shares };
      }),
      wipSeries: wipSeriesOf(arm.wipSeries),
      cycleTimes: cycle.filter((x) => Number.isFinite(x)),
    };
  });
  const baseline = result.arms.find((a) => a.role === "baseline");
  return {
    experiment: def.id,
    kpis: kpisOf(result, project),
    scenarios,
    replications: def.replications,
    seeds: result.seeds,
    provenance: { revision, modelHash: baseline?.manifest?.modelHash ?? "" },
  };
}
