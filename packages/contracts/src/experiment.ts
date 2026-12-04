import { z } from "zod";
import { ErrorInfo } from "./errors.ts";
import { EntityTypeId, ObjectId, ScenarioId, ScenarioRef } from "./ids.ts";
import { MAX_SERIES_BUCKETS, type StationState } from "./metrics.ts";
import { RunManifest, RunStatus, Seed, SeedPolicy } from "./run.ts";
import { ParameterPatch } from "./scenario.ts";
import { Duration, PositiveDuration } from "./units.ts";
import { ValidationIssue } from "./validation.ts";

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
} as const satisfies Record<StationState, `${string}Fraction`>;

export const OBJECT_METRICS = [
  ...Object.values(STATE_FRACTION_METRICS),
  "entered",
  "exited",
  "dropped",
  "occupancyMean",
  "occupancyMax",
  "timeInObjectMean",
  "utilizationCalendar",
  "utilizationScheduledAvailable",
] as const;
export const ENTITY_TYPE_METRICS = ["completed", "cycleTimeMean", "unfinished"] as const;

/** One scalar read from each replication's result. */
export const MetricRef = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("system"), metric: z.enum(SYSTEM_METRICS) }).strict(),
  z
    .object({ scope: z.literal("object"), objectId: ObjectId, metric: z.enum(OBJECT_METRICS) })
    .strict(),
  z
    .object({
      scope: z.literal("entityType"),
      entityTypeId: EntityTypeId,
      metric: z.enum(ENTITY_TYPE_METRICS),
    })
    .strict(),
]);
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

export const GridFactor = z
  .object({
    objectId: ObjectId,
    path: z.array(z.string().min(1)).min(1),
    values: z.array(z.json()).min(1).max(MAX_EXPERIMENT_CANDIDATES),
  })
  .strict()
  .refine((f) => f.path[0] !== "id" && f.path[0] !== "kind", {
    message: "grid factors cannot change an object's id or kind",
    path: ["path"],
  });
export type GridFactor = z.infer<typeof GridFactor>;

/** Full factorial over the factors' values, applied on top of `scenario`. */
export const GridSearch = z
  .object({
    idPrefix: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,47}$/, "idPrefix must be a lowercase slug of at most 48 chars")
      .default("grid"),
    scenario: ScenarioRef.default("baseline"),
    factors: z.array(GridFactor).min(1).max(8),
    maxCandidates: z.number().int().min(1).max(MAX_EXPERIMENT_CANDIDATES).default(100),
  })
  .strict();
export type GridSearch = z.infer<typeof GridSearch>;

/** Id of the grid candidate at `index` (0-based, factorial order, last factor fastest). */
export function gridCandidateId(prefix: string, index: number): string {
  return `${prefix}_${index + 1}`;
}

/** Number of grid candidates; computed without expanding the grid. */
export function gridSize(grid: Pick<GridSearch, "factors">): number {
  return grid.factors.reduce((n, f) => n * f.values.length, 1);
}

export const ExperimentDefinition = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(4000).optional(),
    baseline: ScenarioRef.default("baseline"),
    candidates: z.array(Candidate).default([]),
    grid: GridSearch.optional(),
    horizon: PositiveDuration,
    warmup: Duration.default({ value: 0, unit: "s" }),
    replications: z.number().int().min(1).max(10_000),
    /** Every arm runs the same seed list (common random numbers). */
    seedPolicy: SeedPolicy.default({ kind: "sequential", baseSeed: 1 }),
    /** Ranked lexicographically in the order listed. */
    objectives: z.array(Objective).default([]),
    constraints: z.array(Constraint).default([]),
    /** Extra metrics to report; objective and constraint metrics are always reported. */
    metrics: z.array(MetricRef).default([]),
    /** Record time-weighted WIP in equal buckets of the observation window. */
    wipSeries: z
      .object({ buckets: z.number().int().min(1).max(MAX_SERIES_BUCKETS) })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.seedPolicy.kind === "explicit" && d.seedPolicy.seeds.length !== d.replications) {
      ctx.addIssue({
        code: "custom",
        path: ["seedPolicy", "seeds"],
        message: `explicit seeds must list one seed per replication (${d.replications}), got ${d.seedPolicy.seeds.length}`,
      });
    }
    if (d.objectives.length + d.constraints.length + d.metrics.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["metrics"],
        message: "track at least one metric through objectives, constraints or metrics",
      });
    }
    const ids = new Set<string>();
    d.candidates.forEach((c, i) => {
      if (ids.has(c.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["candidates", i, "id"],
          message: `duplicate candidate id "${c.id}"`,
        });
      }
      ids.add(c.id);
    });
    const grid = d.grid;
    let total = d.candidates.length;
    if (grid !== undefined) {
      const size = gridSize(grid);
      total += size;
      if (size > grid.maxCandidates) {
        const shape = grid.factors.map((f) => f.values.length).join(" x ");
        ctx.addIssue({
          code: "custom",
          path: ["grid", "maxCandidates"],
          message: `grid has ${size} candidates (${shape}), above maxCandidates ${grid.maxCandidates}; remove factor values or raise maxCandidates (at most ${MAX_EXPERIMENT_CANDIDATES})`,
        });
      } else {
        for (let i = 0; i < size; i++) {
          const id = gridCandidateId(grid.idPrefix, i);
          if (ids.has(id)) {
            ctx.addIssue({
              code: "custom",
              path: ["grid", "idPrefix"],
              message: `grid candidate id "${id}" collides with an explicit candidate; choose another idPrefix`,
            });
            break;
          }
        }
      }
    }
    if (total > MAX_EXPERIMENT_CANDIDATES) {
      ctx.addIssue({
        code: "custom",
        path: ["candidates"],
        message: `experiment has ${total} candidates, above the limit of ${MAX_EXPERIMENT_CANDIDATES}; split it into several experiments`,
      });
    }
    const runs = (total + 1) * d.replications;
    if (d.wipSeries !== undefined && runs * d.wipSeries.buckets > MAX_EXPERIMENT_SERIES_POINTS) {
      ctx.addIssue({
        code: "custom",
        path: ["wipSeries", "buckets"],
        message: `${runs} runs x ${d.wipSeries.buckets} WIP buckets exceeds ${MAX_EXPERIMENT_SERIES_POINTS} stored points; use fewer buckets`,
      });
    }
    if (runs > MAX_EXPERIMENT_RUNS) {
      ctx.addIssue({
        code: "custom",
        path: ["replications"],
        message: `experiment needs ${runs} replication runs (${total + 1} arms x ${d.replications}), above the limit of ${MAX_EXPERIMENT_RUNS}; reduce candidates or replications`,
      });
    }
  });
export type ExperimentDefinition = z.infer<typeof ExperimentDefinition>;
export type ExperimentDefinitionInput = z.input<typeof ExperimentDefinition>;

// ------------------------------------------------------------------ results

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

/** Family-wise error rate every comparison verdict holds to. */
export const FAMILY_ALPHA = 0.05;

/**
 * The comparisons judged together: every candidate compared with the baseline on one metric.
 * Holm's step-down procedure keeps the chance of any false "different" in the family at or below
 * `alpha`, however many candidates there are.
 */
export const ComparisonFamily = z
  .object({
    method: z.literal("holm"),
    alpha: z.literal(FAMILY_ALPHA),
    /** Comparisons in the family: the candidates with at least two paired replications. */
    size: z.number().int().min(1),
  })
  .strict();
export type ComparisonFamily = z.infer<typeof ComparisonFamily>;

/**
 * Student-t interval of a paired difference at the level Holm judged it at, 1 − α/d for the
 * comparison's step divisor d. It excludes zero exactly when the comparison is significant.
 */
export const AdjustedInterval = z
  .object({
    level: z
      .number()
      .min(1 - FAMILY_ALPHA)
      .lt(1),
    lower: finite,
    upper: finite,
    halfWidth: finite.nonnegative(),
  })
  .strict();
export type AdjustedInterval = z.infer<typeof AdjustedInterval>;

/**
 * One candidate-minus-baseline comparison judged within its family. A verdict on a comparison
 * cannot exist without the family it was adjusted for.
 */
export const AdjustedTest = z
  .object({
    family: ComparisonFamily,
    /** Paired replications. */
    n: z.number().int().min(2),
    /** Mean paired difference, candidate minus baseline. */
    mean: finite,
    /** Two-sided paired Student-t p-value before adjustment. */
    p: z.number().min(0).max(1),
    /** Holm-adjusted p-value; significant exactly when it is at most the family's alpha. */
    adjustedP: z.number().min(0).max(1),
    interval: AdjustedInterval,
    significant: z.boolean(),
  })
  .strict();
export type AdjustedTest = z.infer<typeof AdjustedTest>;

export const MetricSummary = z
  .object({
    metric: z.string(),
    /** Completed replications whose result has no value for this metric. */
    missing: z.number().int().nonnegative(),
    estimate: Estimate,
    quantiles: QuantileSet.nullable(),
    /** Null for the baseline itself, or when the baseline has no results. Unadjusted 95%. */
    difference: PairedDifference.nullable(),
    /**
     * The difference judged within this metric's family of candidates (Holm). Null for the
     * baseline, a failed arm, or fewer than two paired replications.
     */
    test: AdjustedTest.nullable(),
  })
  .strict();
export type MetricSummary = z.infer<typeof MetricSummary>;

export const ReplicationRecord = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("completed"),
      replication: z.number().int().nonnegative(),
      seed: Seed,
      eventCount: z.number().int().nonnegative(),
      values: z.record(z.string(), finite.nullable()),
      /** Mean WIP per bucket, when the definition asks for a WIP series. */
      wip: z.array(finite.nonnegative()).max(MAX_SERIES_BUCKETS).optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal("failed"),
      replication: z.number().int().nonnegative(),
      seed: Seed,
      error: ErrorInfo,
    })
    .strict(),
  z
    .object({
      status: z.literal("cancelled"),
      replication: z.number().int().nonnegative(),
      seed: Seed,
    })
    .strict(),
]);
export type ReplicationRecord = z.infer<typeof ReplicationRecord>;

export const ConstraintVerdict = z.enum(["satisfied", "violated", "inconclusive", "noData"]);
export type ConstraintVerdict = z.infer<typeof ConstraintVerdict>;

export const ConstraintCheck = z
  .object({
    constraint: Constraint,
    verdict: ConstraintVerdict,
    /** `ci`: judged on the 95% interval; `point`: one replication, judged on its value. */
    basis: z.enum(["ci", "point", "none"]),
  })
  .strict();
export type ConstraintCheck = z.infer<typeof ConstraintCheck>;

export const Feasibility = z
  .object({
    status: z.enum(["feasible", "infeasible", "inconclusive", "unknown"]),
    checks: z.array(ConstraintCheck),
  })
  .strict();
export type Feasibility = z.infer<typeof Feasibility>;

/** Mean WIP per bucket across an arm's replications, with 95% intervals. */
export const WipBand = z
  .object({
    startSeconds: finite.nonnegative(),
    bucketSeconds: finite.positive(),
    points: z.array(Estimate).max(MAX_SERIES_BUCKETS),
  })
  .strict();
export type WipBand = z.infer<typeof WipBand>;

export const ArmResult = z
  .object({
    id: ScenarioRef,
    role: z.enum(["baseline", "candidate"]),
    label: z.string(),
    /** Project scenario the arm starts from. */
    scenario: ScenarioRef,
    /** Patches on top of the base model: the scenario's, then the candidate's. */
    patches: z.array(ParameterPatch),
    status: RunStatus,
    /** Null when the arm could not be planned (see `issues`). */
    manifest: RunManifest.nullable(),
    issues: z.array(ValidationIssue),
    replications: z.array(ReplicationRecord),
    summaries: z.array(MetricSummary),
    feasibility: Feasibility,
    /** Null unless the definition asked for a WIP series. */
    wipSeries: WipBand.nullable().default(null),
  })
  .strict();
export type ArmResult = z.infer<typeof ArmResult>;

export const RankingEntry = z
  .object({
    rank: z.number().int().positive(),
    arm: ScenarioRef,
    feasibility: Feasibility.shape.status,
    objectiveMeans: z.array(finite),
  })
  .strict();
export type RankingEntry = z.infer<typeof RankingEntry>;

/** A candidate whose Holm-adjusted difference against the baseline favours the objective. */
export const Improvement = z.object({ arm: ScenarioRef, test: AdjustedTest }).strict();
export type Improvement = z.infer<typeof Improvement>;

/**
 * What the experiment says about its first objective. Only `best` names a winner, and it can only
 * be built from an improvement that is significant within its Holm family. Every judged verdict
 * carries that family. Infeasible and failed arms are never named.
 */
export const ObjectiveVerdict = z.discriminatedUnion("kind", [
  /** One candidate improved on the baseline and no other improvement is indistinguishable from it. */
  z.object({ kind: z.literal("best"), family: ComparisonFamily, best: Improvement }).strict(),
  /** Several candidates improved on the baseline and the leader's lead over the others is within noise. */
  z
    .object({ kind: z.literal("tie"), family: ComparisonFamily, tied: z.array(Improvement).min(2) })
    .strict(),
  /**
   * No compared candidate improved on the baseline. `unchanged`: every paired difference is exactly
   * zero; `within-noise`: no comparison is significant; `worse`: some are significantly worse, none
   * better; `too-few-replications`: some differences have no interval and none of the rest
   * improved. `family` is null only when no comparison had an interval to judge.
   */
  z
    .object({
      kind: z.literal("no-difference"),
      reason: z.enum(["unchanged", "within-noise", "worse", "too-few-replications"]),
      compared: z.array(ScenarioRef).min(1),
      family: ComparisonFamily.nullable(),
    })
    .strict(),
  /** Every candidate was infeasible, failed or had no paired data, so nothing was compared. */
  z.object({ kind: z.literal("no-candidate") }).strict(),
]);
export type ObjectiveVerdict = z.infer<typeof ObjectiveVerdict>;

export const Ranking = z
  .object({
    objectives: z.array(Objective).min(1),
    /** The verdict on the first objective, from paired differences against the baseline. */
    verdict: ObjectiveVerdict,
    entries: z.array(RankingEntry),
    /** Failed arms, and arms with no mean for some objective. */
    unranked: z.array(ScenarioRef),
    statement: z.string(),
  })
  .strict();
export type Ranking = z.infer<typeof Ranking>;

export const ExperimentStatus = z.enum(["completed", "completedWithErrors", "cancelled"]);
export type ExperimentStatus = z.infer<typeof ExperimentStatus>;

export const ExperimentResult = z
  .object({
    /** 2: comparisons carry their Holm family (`MetricSummary.test`, `ObjectiveVerdict.family`). */
    resultVersion: z.literal(2),
    status: ExperimentStatus,
    definition: ExperimentDefinition,
    seeds: z.array(Seed).min(1),
    metrics: z.array(z.object({ key: z.string(), ref: MetricRef }).strict()),
    assumptions: z
      .object({
        intervals: z.string(),
        pairing: z.string(),
        comparisons: z.string(),
        quantiles: z.string(),
        ranking: z.string(),
      })
      .strict(),
    arms: z.array(ArmResult).min(1),
    ranking: Ranking.nullable(),
  })
  .strict();
export type ExperimentResult = z.infer<typeof ExperimentResult>;

/**
 * An experiment result stored before comparisons carried their family (version 1): per-arm
 * summaries without `test` and a verdict judged by unadjusted intervals. Read only so it can be
 * re-judged; `@torvel/experiments` `upgradeResult` rebuilds it from its replications.
 */
export const ExperimentResultV1 = ExperimentResult.extend({
  resultVersion: z.literal(1),
  arms: z
    .array(ArmResult.extend({ summaries: z.array(MetricSummary.omit({ test: true })) }))
    .min(1),
  assumptions: z.record(z.string(), z.string()),
  ranking: z.unknown(),
});
export type ExperimentResultV1 = z.infer<typeof ExperimentResultV1>;
