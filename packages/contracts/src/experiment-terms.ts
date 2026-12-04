import { z } from "zod";
import { STATISTIC_METRICS, StatisticId } from "./analysis.ts";
import { EntityTypeId, ObjectId, ScenarioId, ScenarioRef } from "./ids.ts";
import type { StationState } from "./metrics.ts";
import { ParameterPatch } from "./scenario.ts";

/**
 * Experiment vocabulary shared by experiment definitions, results and studies: metric
 * references, objectives, constraints, candidates and estimates.
 */
/** Most candidates one experiment may evaluate, grid and explicit together. */
export const MAX_EXPERIMENT_CANDIDATES = 1000;
/** Most replications one experiment may run across all arms. */
export const MAX_EXPERIMENT_RUNS = 250_000;
/** Most WIP series points one experiment may store (runs x buckets). */
export const MAX_EXPERIMENT_SERIES_POINTS = 2_000_000;

export const SYSTEM_METRICS = [
  "arrivals",
  "completions",
  "scrapped",
  "dropped",
  "throughputPerHour",
  "wipMean",
  "wipMax",
  "queueWaitMean",
] as const;
/** Fraction of the observation window a station spent in each state (processors only). */
export const STATE_FRACTION_METRICS = {
  busy: "busyFraction",
  blocked: "blockedFraction",
  starved: "starvedFraction",
  waitingResource: "waitingResourceFraction",
  down: "downFraction",
  offShift: "offShiftFraction",
  setup: "setupFraction",
} as const satisfies Record<StationState, `${string}Fraction`>;

export const OBJECT_METRICS = [
  ...Object.values(STATE_FRACTION_METRICS),
  "entered",
  "exited",
  "dropped",
  "timedOut",
  "measuredMean",
  "occupancyMean",
  "occupancyMax",
  "timeInObjectMean",
  "utilizationCalendar",
  "utilizationScheduledAvailable",
  "travelShare",
  "amountIn",
  "amountOut",
  "levelMean",
] as const;
export const ENTITY_TYPE_METRICS = ["completed", "cycleTimeMean", "unfinished"] as const;

/**
 * Names from a registry that grows with the product (metrics). JSON Schema marks
 * them `x-registry`, so a listing that must not grow with them can point at the
 * full schema instead of inlining the names.
 */
const registryNames = <const T extends readonly string[]>(names: T) =>
  z.enum(names).meta({ "x-registry": true });

/** One scalar read from each replication's result. */
// One `$defs` entry wherever it is used: tools take metrics in several places, and inlining the
// metric names in each would repeat them in every tool definition an agent reads.
export const MetricRef = z
  .discriminatedUnion("scope", [
    z.object({ scope: z.literal("system"), metric: registryNames(SYSTEM_METRICS) }).strict(),
    z
      .object({
        scope: z.literal("object"),
        objectId: ObjectId,
        metric: registryNames(OBJECT_METRICS),
      })
      .strict(),
    z
      .object({
        scope: z.literal("entityType"),
        entityTypeId: EntityTypeId,
        metric: registryNames(ENTITY_TYPE_METRICS),
      })
      .strict(),
    z
      .object({
        scope: z.literal("statistic"),
        statisticId: StatisticId,
        // A fixed list, not a registry: every statistic offers some of these six.
        metric: z.enum(STATISTIC_METRICS),
      })
      .strict(),
  ])
  // Its scopes grow with the product (statistics joined in Wave 4): the core MCP listing points
  // at the full schema instead of inlining every shape (apps/mcp/src/core-schema.ts).
  .meta({ id: "MetricRef", "x-registry": true });
export type MetricRef = z.infer<typeof MetricRef>;

/** Stable column name of a metric, e.g. `object.proc_cutting.utilizationCalendar`. */
export function metricKey(ref: MetricRef): string {
  switch (ref.scope) {
    case "system":
      return `system.${ref.metric}`;
    case "object":
      return `object.${ref.objectId}.${ref.metric}`;
    case "entityType":
      return `entityType.${ref.entityTypeId}.${ref.metric}`;
    case "statistic":
      return `statistic.${ref.statisticId}.${ref.metric}`;
  }
}

export const Objective = z
  .object({ metric: MetricRef, direction: z.enum(["maximize", "minimize"]) })
  .strict();
export type Objective = z.infer<typeof Objective>;

/** Bounds a metric's mean across replications; judged on the mean's 95% interval. */
export const Constraint = z
  .object({ metric: MetricRef, op: z.enum(["<=", "<", ">=", ">"]), threshold: z.number().finite() })
  .strict();
export type Constraint = z.infer<typeof Constraint>;

/**
 * An alternative: a project scenario plus extra patches. With patches, `id`
 * becomes the id of a derived scenario, so it must not name a project scenario.
 */
export const Candidate = z
  .object({
    id: ScenarioId,
    label: z.string().trim().min(1).max(120).optional(),
    scenario: ScenarioRef.default("baseline"),
    patches: z.array(ParameterPatch).default([]),
  })
  .strict();
export type Candidate = z.infer<typeof Candidate>;

const finite = z.number().finite();

/** Student-t interval for a mean from independent replications. */
export const ConfidenceInterval = z
  .object({
    level: z.literal(0.95),
    lower: finite,
    upper: finite,
    halfWidth: finite.nonnegative(),
  })
  .strict();
export type ConfidenceInterval = z.infer<typeof ConfidenceInterval>;

/** A mean with a 95% interval, from two or more observations. */
export const IntervalEstimate = z
  .object({
    kind: z.literal("interval"),
    n: z.number().int().min(2),
    mean: finite,
    stdDev: finite.nonnegative(),
    ci: ConfidenceInterval,
  })
  .strict();
export type IntervalEstimate = z.infer<typeof IntervalEstimate>;

/** A mean with its uncertainty; an interval exists only from two observations on. */
export const Estimate = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("empty"), n: z.literal(0) }).strict(),
  z
    .object({
      kind: z.literal("insufficient"),
      n: z.literal(1),
      mean: finite,
      reason: z.string(),
    })
    .strict(),
  IntervalEstimate,
]);
export type Estimate = z.infer<typeof Estimate>;

export const QuantileSet = z
  .object({
    method: z.literal("hyndman-fan-7"),
    sample: z.literal("replication values"),
    points: z.array(z.object({ p: z.number().min(0).max(1), value: finite }).strict()),
  })
  .strict();
export type QuantileSet = z.infer<typeof QuantileSet>;

/** Candidate minus baseline, per common seed. */
export const PairedDifference = z
  .object({
    baseline: ScenarioRef,
    pairs: z.number().int().nonnegative(),
    estimate: Estimate,
  })
  .strict();
export type PairedDifference = z.infer<typeof PairedDifference>;
