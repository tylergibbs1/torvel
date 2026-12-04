import { z } from "zod";
import { DatasetId, DatasetSeries, StatisticId, StatisticResult } from "./analysis.ts";
import { EntityTypeId, ObjectId } from "./ids.ts";
import { OBJECT_KINDS } from "./model.ts";
import { Seed } from "./run.ts";
import { Sketch } from "./sketch.ts";

const count = z.number().int().nonnegative();
const seconds = z.number().finite().nonnegative();

/** Per-entity statistic. `stdDev` is null below two observations. */
export const SampleStat = z
  .object({
    count: z.number().int().positive(),
    mean: z.number().finite(),
    stdDev: z.number().finite().nullable(),
    min: z.number().finite(),
    max: z.number().finite(),
  })
  .strict();
export type SampleStat = z.infer<typeof SampleStat>;

/** Time-weighted statistic over the observation window. `mean` is null for an empty window. */
export const TimeWeightedStat = z
  .object({
    mean: z.number().finite().nullable(),
    max: z.number().finite(),
    final: z.number().finite(),
  })
  .strict();
export type TimeWeightedStat = z.infer<typeof TimeWeightedStat>;

export const STATION_STATES = [
  "busy",
  "blocked",
  "starved",
  "waitingResource",
  "down",
  "offShift",
  "setup",
] as const;
export const StationState = z.enum(STATION_STATES);

/** Seconds per state; a state added after a result was stored reads as 0 s there. */
const StateSeconds = z.preprocess(
  (raw) =>
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? { ...Object.fromEntries(STATION_STATES.map((s) => [s, 0])), ...raw }
      : raw,
  z.record(StationState, seconds),
);
export type StationState = z.infer<typeof StationState>;

export const Utilization = z
  .object({
    capacity: z.number().int().positive(),
    busyUnitSeconds: seconds,
    /** Seconds not down and on shift (processors also count work finishing past shift end). */
    availableSeconds: seconds,
    /** busyUnitSeconds / (capacity x window length). */
    calendar: z.number().finite().nullable(),
    /** busyUnitSeconds / (capacity x availableSeconds); null when never available. */
    scheduledAvailable: z.number().finite().nullable(),
    /** Unit-seconds spent walking / (capacity x window length); pools with movement only. */
    travel: z.number().finite().nullable().optional(),
  })
  .strict();
export type Utilization = z.infer<typeof Utilization>;

/**
 * What a fluid object moved over the window, in base units (litres or kilograms). `level` is a
 * tank's content over time; `byProduct` what a drain or filler took of each product.
 */
export const FluidMetrics = z
  .object({
    unit: z.enum(["L", "kg"]),
    amountIn: z.number().finite().nonnegative(),
    amountOut: z.number().finite().nonnegative(),
    level: TimeWeightedStat.nullable(),
    byProduct: z.record(z.string(), z.number().finite().nonnegative()).optional(),
  })
  .strict();
export type FluidMetrics = z.infer<typeof FluidMetrics>;

export const ObjectMetrics = z
  .object({
    kind: z.enum(OBJECT_KINDS),
    entered: count,
    exited: count,
    occupancy: TimeWeightedStat,
    /** Seconds from entering to leaving, for entities that left during the window. */
    timeInObject: SampleStat.nullable(),
    /** Seconds spent in each station state (processors only). */
    states: StateSeconds.nullable(),
    utilization: Utilization.nullable(),
    /** Entities a queue removed during the window: full with `whenFull: "drop"`, or timed out to leave. */
    dropped: count.default(0),
    /** Entities whose queue timeout ran out during the window, whether they left or were diverted. */
    timedOut: count.default(0),
    /** Seconds since a Measure start, for entities that passed this Measure end (measure ends only). */
    measured: SampleStat.nullable().optional(),
    /** Fluid objects only. */
    fluid: FluidMetrics.optional(),
  })
  .strict();
export type ObjectMetrics = z.infer<typeof ObjectMetrics>;

/**
 * Entity accounting over the window:
 * inSystemAtStart + arrivals + created = completions + scrapped + dropped + consumed + inSystemAtEnd,
 * where `created`/`consumed` count entities produced/absorbed by batch and split and
 * `dropped` those removed by full queues set to drop (0 in results saved before it existed).
 */
export const Conservation = z
  .object({
    inSystemAtStart: count,
    arrivals: count,
    created: count,
    completions: count,
    scrapped: count,
    dropped: count.default(0),
    consumed: count,
    inSystemAtEnd: count,
    balanced: z.boolean(),
  })
  .strict();
export type Conservation = z.infer<typeof Conservation>;

export const EntityTypeMetrics = z
  .object({
    completed: count,
    /** Cycle time (seconds) of the cohort that completed during the window. */
    cycleTime: SampleStat.nullable(),
    /** Entities of this type still in the system at the end of the window. */
    unfinished: count,
    unfinishedMeanAgeSeconds: z.number().finite().nullable(),
  })
  .strict();
export type EntityTypeMetrics = z.infer<typeof EntityTypeMetrics>;

/** Most buckets a WIP time series may have; keeps stored results bounded. */
export const MAX_SERIES_BUCKETS = 120;

/** Time-weighted mean WIP in equal buckets of the observation window, oldest first. */
export const WipSeries = z
  .object({
    startSeconds: seconds,
    bucketSeconds: z.number().finite().positive(),
    means: z.array(z.number().finite().nonnegative()).min(1).max(MAX_SERIES_BUCKETS),
  })
  .strict();
export type WipSeries = z.infer<typeof WipSeries>;

/**
 * Opt-in time series (`observe.buckets`): time-weighted mean WIP and mean occupancy of every flow
 * object per equal bucket of the observation window, oldest first.
 */
export const ObservedSeries = z
  .object({
    startSeconds: seconds,
    bucketSeconds: z.number().finite().positive(),
    wip: z.array(z.number().finite().nonnegative()).min(1).max(MAX_SERIES_BUCKETS),
    objects: z.record(
      ObjectId,
      z.array(z.number().finite().nonnegative()).min(1).max(MAX_SERIES_BUCKETS),
    ),
  })
  .strict();
export type ObservedSeries = z.infer<typeof ObservedSeries>;

/**
 * Opt-in per-entity observations (`observe.tallies`) in seconds, as relative-accuracy sketches of
 * the same values the matching SampleStat summarises. A key is missing when nothing was observed.
 */
export const Tallies = z
  .object({
    cycleTime: z.record(EntityTypeId, Sketch),
    timeInObject: z.record(ObjectId, Sketch),
    queueWait: Sketch.nullable(),
  })
  .strict();
export type Tallies = z.infer<typeof Tallies>;

/**
 * A loop of waits still blocked when the run reached its horizon, which was not stopped as a
 * deadlock only because the coupled model may resize one of `resizable` (docs/
 * simulation-semantics.md, "Deadlock"). `loop` names the flow object of each waiter round the
 * loop, from where it was first found; `message` says it all in one sentence.
 */
export const OpenLoopWarning = z
  .object({
    kind: z.literal("openLoop"),
    loop: z.array(ObjectId).min(1),
    blockedFromSeconds: seconds,
    resizable: z.array(ObjectId).min(1),
    message: z.string().min(1),
  })
  .strict();
export type OpenLoopWarning = z.infer<typeof OpenLoopWarning>;

/** Something about a finished run its numbers alone do not show. */
export const RunWarning = z.discriminatedUnion("kind", [OpenLoopWarning]);
export type RunWarning = z.infer<typeof RunWarning>;

export const ReplicationResult = z
  .object({
    replication: z.number().int().nonnegative(),
    seed: Seed,
    status: z.enum(["completed", "cancelled"]),
    window: z.object({ startSeconds: seconds, endSeconds: seconds }).strict(),
    eventCount: count,
    system: z
      .object({
        arrivals: count,
        completions: count,
        scrapped: count,
        /** Entities full queues dropped (`whenFull: "drop"`). */
        dropped: count.default(0),
        throughputPerHour: z.number().finite().nullable(),
        wip: TimeWeightedStat,
        queueWait: SampleStat.nullable(),
      })
      .strict(),
    conservation: Conservation,
    entityTypes: z.record(EntityTypeId, EntityTypeMetrics),
    objects: z.record(ObjectId, ObjectMetrics),
    /** Present when the run was asked for a WIP series. */
    wipSeries: WipSeries.optional(),
    /** Present when the run was asked to observe buckets. */
    series: ObservedSeries.optional(),
    /** Present when the run was asked to observe tallies. */
    tallies: Tallies.optional(),
    /** Present when the model defines datasets. */
    datasets: z.record(DatasetId, DatasetSeries).optional(),
    /** Present when the model defines user statistics. */
    statistics: z.record(StatisticId, StatisticResult).optional(),
    /** Present when there is something to warn of. */
    warnings: z.array(RunWarning).min(1).optional(),
  })
  .strict();
export type ReplicationResult = z.infer<typeof ReplicationResult>;
