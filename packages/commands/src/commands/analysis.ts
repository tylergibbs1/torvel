import {
  EntityTypeId,
  Estimate,
  ObjectId,
  type ReplicationResult,
  SKETCH_RELATIVE_ACCURACY,
  type Sketch,
  TorvelError,
} from "@torvel/contracts";
import { estimate } from "@torvel/experiments";
import {
  type BatchMeansResult,
  batchMeans,
  mergeSketches,
  mser,
  sketchHistogram,
  sketchQuantile,
} from "@torvel/experiments/analysis";
import { RunId } from "@torvel/persistence";
import { z } from "zod";
import { defineCommand } from "../command.ts";

const RunTarget = RunId.describe(
  "Run id of a batch run started with observe (simulation.start), from job.status or results.list.",
);

const Interval = z.object({ lower: z.number(), upper: z.number() }).strict();

const SteadyState = z
  .object({
    method: z.literal("non-overlapping batch means"),
    batches: z.number().int(),
    batchSize: z.number().int().describe("Buckets per batch."),
    mean: z.number(),
    ci95: Interval,
    halfWidth: z.number(),
    lag1: z.number().describe("Lag-1 autocorrelation of the batch means."),
    verdict: z
      .enum(["independent", "correlated"])
      .describe(
        '"correlated": batches shorter than five correlation times; the interval is likely too narrow.',
      ),
  })
  .strict();

const SeriesWhich = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("wip") }).strict(),
  z.object({ kind: z.literal("occupancy"), objectId: ObjectId }).strict(),
]);

function steady(b: BatchMeansResult | null): z.infer<typeof SteadyState> | null {
  if (b === null) return null;
  return {
    method: "non-overlapping batch means",
    batches: b.batches,
    batchSize: b.batchSize,
    mean: b.mean,
    ci95: { lower: b.lower, upper: b.upper },
    halfWidth: b.halfWidth,
    lag1: b.lag1,
    verdict: b.verdict,
  };
}

function observed<T>(
  runId: string,
  replications: readonly ReplicationResult[],
  pick: (r: ReplicationResult) => T | undefined,
  what: string,
): T[] {
  const values = replications.flatMap((r) => {
    const v = pick(r);
    return v === undefined ? [] : [v];
  });
  if (values.length === 0) {
    throw new TorvelError(
      "not_found",
      `Run ${runId} has no ${what}. Rerun it with simulation.start observe: {buckets: 96, tallies: true}.`,
    );
  }
  return values;
}

export const resultsSeries = defineCommand({
  name: "results.series",
  title: "Time series",
  use: "Use to plot WIP or an object's occupancy over time, find a warm-up period, or get a steady-state interval from one long run.",
  description:
    'Time-weighted (time-persistent) series of a batch run recorded with simulation.start observe.buckets: per equal time bucket, the mean across replications with a 95% Student-t band. Adds an MSER-5 warm-up suggestion (White 1997) on the replication-averaged series, flagged unreliable when it falls in the second half (run longer), and for one replication the non-overlapping batch-means 95% interval of the long-run mean over the whole window (Schmeiser 1982; Law ch. 9), with a correlation verdict; truncate: "mser" adds one after a reliable MSER cut. format csv adds the table as text.',
  scope: "read",
  ui: { label: "Time Series", icon: "timeline" },
  input: {
    runId: RunTarget,
    series: SeriesWhich.default({ kind: "wip" }).describe(
      'Which series: {kind: "wip"} or {kind: "occupancy", objectId}.',
    ),
    replication: z
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe("Replication index used for the batch-means steady-state interval."),
    truncate: z
      .enum(["none", "mser"])
      .default("none")
      .describe(
        'Steady-state interval window. "none" (default): the whole measured window. "mser": also an interval after the MSER-5 cut, applied only when the cut is reliable (first half of the window). In coverage tests truncation did not improve coverage (whole window 0.953, guarded MSER cut 0.955; an unguarded cut 0.90), so it is opt-in.',
      ),
    format: z.enum(["json", "csv"]).default("json"),
  },
  output: z
    .object({
      runId: z.string(),
      label: z.string(),
      method: z.literal("time-weighted"),
      startSeconds: z.number(),
      bucketSeconds: z.number(),
      replications: z.number().int(),
      points: z.array(
        z
          .object({
            timeSeconds: z.number().describe("Bucket start."),
            mean: z.number(),
            ci95: Interval.nullable(),
          })
          .strict(),
      ),
      warmup: z
        .object({
          method: z.literal("MSER-5"),
          suggestedSeconds: z.number().describe("Simulation time to treat as warm-up."),
          reliable: z.boolean(),
        })
        .strict()
        .nullable(),
      steadyState: z
        .object({
          replication: z.number().int(),
          fullWindow: SteadyState.nullable(),
          truncation: z
            .enum(["none", "mser", "mser-unreliable"])
            .describe(
              '"mser-unreliable": truncation was asked for but the MSER cut fell in the second half, so none was applied.',
            ),
          afterWarmup: SteadyState.nullable().describe(
            'The interval after the MSER cut; null unless truncation is "mser".',
          ),
        })
        .strict(),
      notes: z.array(z.string()),
      csv: z.string().nullable(),
    })
    .strict(),
  examples: [
    { title: "WIP over time", input: { runId: "run_20261202120000000_a1b2c3" } },
    {
      title: "Packer queue as CSV",
      input: {
        runId: "run_20261202120000000_a1b2c3",
        series: { kind: "occupancy", objectId: "q_packing" },
        format: "csv",
      },
    },
  ],
  handler: async (input, { session }) => {
    const run = await session.getRun(input.runId);
    const which = input.series;
    const series = observed(run.runId, run.replications, (r) => r.series, "time series");
    const rows = series.map((s) => (which.kind === "wip" ? s.wip : s.objects[which.objectId]));
    if (rows.some((r) => r === undefined)) {
      throw new TorvelError(
        "not_found",
        `Run ${run.runId} has no occupancy series for ${which.kind === "occupancy" ? which.objectId : "wip"}; series exist for: ${Object.keys(series[0]?.objects ?? {}).join(", ")}.`,
      );
    }
    const values = rows as number[][];
    const first = series[0] as NonNullable<ReplicationResult["series"]>;
    const buckets = values[0]?.length ?? 0;
    const bands = Array.from({ length: buckets }, (_, i) => estimate(values.map((v) => v[i] ?? 0)));
    const means = bands.map((e) => (e.kind === "empty" ? 0 : e.mean));
    const points = bands.map((e, i) => ({
      timeSeconds: first.startSeconds + i * first.bucketSeconds,
      mean: means[i] as number,
      ci95: e.kind === "interval" ? { lower: e.ci.lower, upper: e.ci.upper } : null,
    }));
    const cut = mser(means, buckets >= 40 ? 5 : 1);
    const one = values[input.replication];
    if (one === undefined) {
      throw new TorvelError(
        "invalid_input",
        `Run ${run.runId} has ${values.length} replication(s) with series; replication must be below that.`,
      );
    }
    const notes = [
      "Bucket means are time-weighted, so each bucket counts for the time it covers.",
      "The steady-state interval treats one replication as a long run; with several replications, the across-replication band is the safer interval.",
    ];
    if (cut !== null && !cut.reliable)
      notes.push(
        "MSER put the warm-up in the second half of the window: the series may not have settled; run longer.",
      );
    // An unreliable cut is never applied: those cuts are what lost coverage in the tests
    // (packages/experiments/test/batch-means-coverage.test.ts).
    const truncation =
      input.truncate === "none"
        ? ("none" as const)
        : cut?.reliable
          ? ("mser" as const)
          : ("mser-unreliable" as const);
    if (buckets < 10)
      notes.push("Fewer than 10 buckets: no batch-means interval; observe more buckets.");
    const label = which.kind === "wip" ? "Work in process" : `Occupancy of ${which.objectId}`;
    const csv =
      input.format === "csv"
        ? [
            "time_seconds,mean,ci95_lower,ci95_upper",
            ...points.map(
              (p) => `${p.timeSeconds},${p.mean},${p.ci95?.lower ?? ""},${p.ci95?.upper ?? ""}`,
            ),
          ].join("\r\n")
        : null;
    return {
      runId: run.runId,
      label,
      method: "time-weighted" as const,
      startSeconds: first.startSeconds,
      bucketSeconds: first.bucketSeconds,
      replications: values.length,
      points,
      warmup:
        cut === null
          ? null
          : {
              method: "MSER-5" as const,
              suggestedSeconds: first.startSeconds + cut.truncate * first.bucketSeconds,
              reliable: cut.reliable,
            },
      steadyState: {
        replication: input.replication,
        fullWindow: steady(batchMeans(one)),
        truncation,
        afterWarmup:
          truncation === "mser" && cut !== null
            ? steady(batchMeans(one.slice(cut.truncate)))
            : null,
      },
      notes,
      csv,
    };
  },
});

const TallyWhich = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cycleTime"), entityTypeId: EntityTypeId }).strict(),
  z.object({ kind: z.literal("timeInObject"), objectId: ObjectId }).strict(),
  z.object({ kind: z.literal("queueWait") }).strict(),
]);

const DEFAULT_PERCENTILES = [0.5, 0.9, 0.95, 0.99];

export const resultsDistribution = defineCommand({
  name: "results.distribution",
  title: "Distribution",
  use: "Use for percentiles and histograms of per-entity times (cycle time, time in an object, queue wait), e.g. the 95th percentile lead time.",
  description:
    "Per-entity (tally) distribution of a batch run recorded with simulation.start observe.tallies, in seconds: histogram, exact count and mean, and percentiles two ways: pooled over every observation from a relative-accuracy sketch (within 1% of the exact sample value of that rank; a point estimate with no interval), and the mean of the per-replication percentiles with a 95% Student-t interval across replications (the interval to report).",
  scope: "read",
  ui: { label: "Distribution", icon: "chart-bars" },
  input: {
    runId: RunTarget,
    tally: TallyWhich.describe(
      'Which observations: {kind: "cycleTime", entityTypeId}, {kind: "timeInObject", objectId} or {kind: "queueWait"}.',
    ),
    bins: z.number().int().min(5).max(60).default(20),
    percentiles: z
      .array(z.number().gt(0).lt(1))
      .min(1)
      .max(10)
      .default(DEFAULT_PERCENTILES)
      .describe("Probabilities, e.g. [0.5, 0.95]."),
  },
  output: z
    .object({
      runId: z.string(),
      label: z.string(),
      method: z.literal("per-entity"),
      unit: z.literal("s"),
      observations: z.number().int(),
      replications: z.number().int(),
      mean: z.number(),
      min: z.number(),
      max: z.number(),
      relativeAccuracy: z.number(),
      histogram: z
        .object({ edges: z.array(z.number()), counts: z.array(z.number().int()) })
        .strict(),
      percentiles: z.array(
        z
          .object({
            p: z.number(),
            pooled: z
              .number()
              .describe("Over all observations, within relativeAccuracy; no interval."),
            acrossReplications: Estimate.describe(
              "Mean of per-replication percentiles, 95% t interval.",
            ),
          })
          .strict(),
      ),
      notes: z.array(z.string()),
    })
    .strict(),
  examples: [
    {
      title: "Lead-time percentiles",
      input: {
        runId: "run_20261202120000000_a1b2c3",
        tally: { kind: "cycleTime", entityTypeId: "part" },
      },
    },
    {
      title: "Queue wait, 99th percentile",
      input: {
        runId: "run_20261202120000000_a1b2c3",
        tally: { kind: "queueWait" },
        percentiles: [0.99],
      },
    },
  ],
  handler: async (input, { session }) => {
    const run = await session.getRun(input.runId);
    const which = input.tally;
    const tallies = observed(run.runId, run.replications, (r) => r.tallies, "per-entity tallies");
    const pick = (t: (typeof tallies)[number]): Sketch | null | undefined =>
      which.kind === "cycleTime"
        ? t.cycleTime[which.entityTypeId]
        : which.kind === "timeInObject"
          ? t.timeInObject[which.objectId]
          : t.queueWait;
    const sketches = tallies.flatMap((t) => {
      const s = pick(t);
      return s ? [s] : [];
    });
    const label =
      which.kind === "cycleTime"
        ? `Cycle time of ${which.entityTypeId}`
        : which.kind === "timeInObject"
          ? `Time in ${which.objectId}`
          : "Queue wait";
    const pooled = mergeSketches(sketches);
    if (pooled === null) {
      throw new TorvelError(
        "not_found",
        `Run ${run.runId} observed no values for ${label.toLowerCase()}.`,
      );
    }
    const notes = [
      "Each percentile across replications is one value per replication, so its interval is valid for independent replications; pooled percentiles mix replications and carry no interval.",
    ];
    if (sketches.length < tallies.length)
      notes.push(
        `${tallies.length - sketches.length} replication(s) observed none and are left out.`,
      );
    return {
      runId: run.runId,
      label,
      method: "per-entity" as const,
      unit: "s" as const,
      observations: pooled.count,
      replications: sketches.length,
      mean: pooled.sum / pooled.count,
      min: pooled.min,
      max: pooled.max,
      relativeAccuracy: SKETCH_RELATIVE_ACCURACY,
      histogram: sketchHistogram(pooled, input.bins),
      percentiles: input.percentiles.map((p) => ({
        p,
        pooled: sketchQuantile(pooled, p),
        acrossReplications: estimate(sketches.map((s) => sketchQuantile(s, p))),
      })),
      notes,
    };
  },
});
