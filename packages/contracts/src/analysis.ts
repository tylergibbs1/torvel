import { z } from "zod";
import { ObjectId } from "./ids.ts";
import { PositiveDuration } from "./units.ts";

// What a model asks a run to observe beyond the built-in metrics: datasets (time series of an
// expression) and user statistics (tallies and time-weighted levels). Both only observe: a run
// with them has the same events, trace and metrics as one without (docs/simulation-semantics.md).

const slug = (what: string) =>
  z
    .string()
    .regex(
      /^[a-z][a-z0-9_]{0,63}$/,
      `${what} must be a lowercase slug: a letter, then letters, digits or "_" (max 64 chars)`,
    );

export const DatasetId = slug("Dataset id").brand<"DatasetId">();
export type DatasetId = z.infer<typeof DatasetId>;

export const StatisticId = slug("Statistic id").brand<"StatisticId">();
export type StatisticId = z.infer<typeof StatisticId>;

/** Most datasets and statistics one model may define, each. */
export const MAX_OBSERVERS = 32;
/** Most points a dataset keeps per replication; more are thinned (see `DatasetSeries`). */
const MAX_DATASET_POINTS = 5000;
const DEFAULT_DATASET_POINTS = 500;

const ExpressionText = z.string().trim().min(1).max(4000);

/**
 * When a dataset takes a value: `change` after every event that changes it (several changes at
 * one instant keep the last), `interval` every `every` from time 0, the value in force then.
 */
const DatasetSampling = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("change") }).strict(),
  z.object({ kind: z.literal("interval"), every: PositiveDuration }).strict(),
]);
type DatasetSampling = z.infer<typeof DatasetSampling>;

/**
 * A time series of `expr` (docs/expressions.md, state functions allowed, no attributes and no
 * random draws) over the whole run, warm-up included. Its value is a number, a duration (kept in
 * seconds) or a condition (1 while it holds, 0 otherwise).
 */
export const Dataset = z
  .object({
    id: DatasetId,
    name: z.string().trim().min(1).max(120),
    expr: ExpressionText,
    sample: DatasetSampling.default({ kind: "change" }),
    maxPoints: z.number().int().min(10).max(MAX_DATASET_POINTS).default(DEFAULT_DATASET_POINTS),
  })
  .strict();
export type Dataset = z.infer<typeof Dataset>;
export type DatasetInput = z.input<typeof Dataset>;

const statisticBase = {
  id: StatisticId,
  name: z.string().trim().min(1).max(120),
};

/**
 * `tally`: every entity entering object `at` (and meeting `when`, if given) adds `value`
 * evaluated for it: count, sum, mean, min and max. `level`: `value` read after every event and
 * averaged over time: the time-weighted mean, min, max and final value. A condition counts as 1
 * while it holds, so its time-weighted mean is the share of time in that state. Both cover the
 * observation window [warm-up, end], as every built-in metric does.
 */
export const Statistic = z.discriminatedUnion("kind", [
  z
    .object({
      ...statisticBase,
      kind: z.literal("tally"),
      at: ObjectId,
      value: ExpressionText,
      when: ExpressionText.optional(),
    })
    .strict(),
  z.object({ ...statisticBase, kind: z.literal("level"), value: ExpressionText }).strict(),
]);
export type Statistic = z.infer<typeof Statistic>;
export type StatisticInput = z.input<typeof Statistic>;

const finite = z.number().finite();
const count = z.number().int().nonnegative();

/**
 * One replication's dataset. Points are thinned to fit `maxPoints`: once full, every second kept
 * point is dropped and from then on only every `stride`-th sample is kept, so the points stay
 * spread over the whole run. `samples` counts every sample taken; `final` is the value at the end.
 */
export const DatasetSeries = z
  .object({
    sampling: z.enum(["change", "interval"]),
    unit: z.enum(["number", "s"]),
    timesSeconds: z.array(finite.nonnegative()).max(MAX_DATASET_POINTS),
    values: z.array(finite).max(MAX_DATASET_POINTS),
    stride: z.number().int().positive(),
    samples: count,
    final: finite,
  })
  .strict()
  .refine((s) => s.timesSeconds.length === s.values.length, "times and values must align");
export type DatasetSeries = z.infer<typeof DatasetSeries>;

/** One replication's user statistic over the observation window; `unit` "s" for durations. */
export const StatisticResult = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("tally"),
      unit: z.enum(["number", "s"]),
      count,
      sum: finite,
      mean: finite.nullable(),
      min: finite.nullable(),
      max: finite.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("level"),
      unit: z.enum(["number", "s"]),
      /** Time-weighted mean; null for an empty window. */
      mean: finite.nullable(),
      min: finite,
      max: finite,
      final: finite,
    })
    .strict(),
]);
export type StatisticResult = z.infer<typeof StatisticResult>;

/** What a statistic reports, as a metric of experiments and queries. */
export const STATISTIC_METRICS = ["count", "sum", "mean", "min", "max", "final"] as const;
export type StatisticMetric = (typeof STATISTIC_METRICS)[number];

/** Whether a statistic of `kind` reports `metric`: a tally has no final value, a level no count or sum. */
export function statisticHas(kind: Statistic["kind"], metric: StatisticMetric): boolean {
  return kind === "tally" ? metric !== "final" : metric !== "count" && metric !== "sum";
}

/** A statistic's metric from one replication; null when its kind has no such value or it is empty. */
export function statisticValue(r: StatisticResult, metric: StatisticMetric): number | null {
  switch (metric) {
    case "count":
    case "sum":
      return r.kind === "tally" ? r[metric] : null;
    case "final":
      return r.kind === "level" ? r.final : null;
    case "mean":
    case "min":
    case "max":
      return r[metric];
  }
}
