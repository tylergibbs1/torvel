import {
  Estimate,
  type ExperimentResult,
  ExperimentStatus,
  type MetricRef,
  metricKey,
  OBJECT_KINDS,
  ObjectId,
  type ObjectKind,
  objectMetricApplies,
  type ReplicationResult,
  ReplicationResult as ReplicationResultSchema,
  RunManifest,
  RunStatus,
  ScenarioRef,
  Seed,
  STATISTIC_METRICS,
  StatisticId,
  type StatisticResult,
  SYSTEM_METRICS,
  statisticHas,
  ValidationIssue,
} from "@torvel/contracts";
import { estimate, readMetric } from "@torvel/experiments";
import { type ExperimentId, RunId } from "@torvel/persistence";
import { z } from "zod";

const OBJECT_SUMMARY_METRICS = [
  "utilizationCalendar",
  "occupancyMean",
  "timeInObjectMean",
  "dropped",
  "timedOut",
  "measuredMean",
  "travelShare",
  "amountIn",
  "amountOut",
  "levelMean",
] as const;

export const RunSummary = z
  .object({
    scenario: ScenarioRef,
    status: RunStatus,
    replications: z.number().int().nonnegative(),
    /** Keyed by metric key (`system.throughputPerHour`, `object.<id>.utilizationCalendar`, ...). */
    metrics: z.record(z.string(), Estimate),
    /** Kind of every object with summarized metrics, for grouping and labelling. */
    objectKinds: z.record(ObjectId, z.enum(OBJECT_KINDS)),
    conservationBalanced: z.boolean(),
    warnings: z.array(ValidationIssue),
  })
  .strict();
export type RunSummary = z.infer<typeof RunSummary>;

/** A finished simulation run, held in memory and stored under `runs/<runId>/`. */
export const RunRecord = z
  .object({
    runId: RunId,
    manifest: RunManifest,
    summary: RunSummary,
    replications: z.array(ReplicationResultSchema),
  })
  .strict();
export type RunRecord = z.infer<typeof RunRecord>;

export interface ExperimentRecord {
  readonly experimentId: ExperimentId;
  readonly result: ExperimentResult;
  /** Session revision it ran on; null once reloaded from disk in a later session. */
  readonly revision: number | null;
  /** `baseModelHash` of the project when it started (project.info reports the same). */
  readonly baseModelHash: string;
}

/** What `runs/<runId>/summary.json` holds. */
export const StoredRunBody = z
  .object({ summary: RunSummary, replications: z.array(ReplicationResultSchema) })
  .strict();

/** What `runs/<expId>/manifest.json` holds; the full result is its summary.json. */
export const ExperimentManifest = z
  .object({
    manifestVersion: z.literal(1),
    kind: z.literal("experiment"),
    name: z.string(),
    status: ExperimentStatus,
    seeds: z.array(Seed),
    arms: z.array(z.object({ id: ScenarioRef, modelHash: z.string().nullable() }).strict()),
    /** The project's base model when it started; missing in manifests written before it existed. */
    baseModelHash: z.string().optional(),
  })
  .strict();
export type ExperimentManifest = z.infer<typeof ExperimentManifest>;

function objectKinds(replications: readonly ReplicationResult[]) {
  const kinds = new Map<ObjectId, ObjectKind>();
  for (const r of replications) {
    for (const [id, o] of Object.entries(r.objects)) kinds.set(ObjectId.parse(id), o.kind);
  }
  return new Map([...kinds].sort(([a], [b]) => a.localeCompare(b)));
}

/** Each user statistic a replication recorded, by id in id order, with its kind. */
function statisticKinds(replications: readonly ReplicationResult[]) {
  const kinds = new Map<StatisticId, StatisticResult["kind"]>();
  for (const r of replications) {
    for (const [id, s] of Object.entries(r.statistics ?? {}))
      kinds.set(StatisticId.parse(id), s.kind);
  }
  return [...kinds].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * Metrics summarized for every run: all system metrics, the key per-object
 * metrics that apply to each object's kind (no utilization for a queue, no
 * occupancy for a sink) and every metric of each user statistic.
 */
export function summaryMetrics(replications: readonly ReplicationResult[]): MetricRef[] {
  return [
    ...SYSTEM_METRICS.map((metric) => ({ scope: "system" as const, metric })),
    ...[...objectKinds(replications)].flatMap(([objectId, kind]) =>
      OBJECT_SUMMARY_METRICS.filter((metric) => objectMetricApplies(kind, metric)).map(
        (metric) => ({ scope: "object" as const, objectId, metric }),
      ),
    ),
    ...statisticKinds(replications).flatMap(([statisticId, kind]) =>
      STATISTIC_METRICS.filter((metric) => statisticHas(kind, metric)).map((metric) => ({
        scope: "statistic" as const,
        statisticId,
        metric,
      })),
    ),
  ];
}

export function metricValues(
  replications: readonly ReplicationResult[],
  ref: MetricRef,
): (number | null)[] {
  return replications.map((r) => readMetric(r, ref));
}

export function summarizeRun(
  manifest: RunManifest,
  replications: readonly ReplicationResult[],
  warnings: readonly ValidationIssue[],
): RunSummary {
  const metrics: Record<string, Estimate> = {};
  const kinds: Record<string, ObjectKind> = {};
  for (const ref of summaryMetrics(replications)) {
    const values = metricValues(replications, ref).filter((v): v is number => v !== null);
    metrics[metricKey(ref)] = estimate(values);
  }
  for (const [id, kind] of objectKinds(replications)) kinds[id] = kind;
  return {
    scenario: manifest.scenario,
    status: manifest.status,
    replications: replications.length,
    metrics,
    objectKinds: kinds,
    conservationBalanced: replications.every((r) => r.conservation.balanced),
    warnings: [...warnings],
  };
}

/** Mean of an estimate, or null when empty. */
export function estimateMean(e: Estimate): number | null {
  return e.kind === "empty" ? null : e.mean;
}
