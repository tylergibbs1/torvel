import { z } from "zod";
import {
  Candidate,
  Constraint,
  Estimate,
  MAX_EXPERIMENT_CANDIDATES,
  MAX_EXPERIMENT_RUNS,
  MetricRef,
  Objective,
} from "./experiment-terms.ts";
import { ObjectId, ScenarioRef } from "./ids.ts";
import { Seed } from "./run.ts";
import { Duration, PositiveDuration } from "./units.ts";

/**
 * Studies: experiments that choose their own design points (sweeps, Monte Carlo, sensitivity,
 * optimization, calibration, replications to a precision target). Every point is a candidate
 * scenario run with the study's common seed list, so a study stores as an ordinary experiment
 * result plus its analysis (`ExperimentResult.study`). Methods and their sources:
 * docs/experiments-methods.md.
 */

const finite = z.number().finite();

const FactorId = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,47}$/, "factor id must be a lowercase slug of at most 48 chars");
export type FactorId = z.infer<typeof FactorId>;

/** The values a factor may take. */
export const FactorDomain = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("continuous"), min: finite, max: finite })
    .strict()
    .refine((d) => d.min < d.max, { message: "min must be below max", path: ["max"] }),
  z
    .object({ kind: z.literal("integer"), min: z.number().int(), max: z.number().int() })
    .strict()
    .refine((d) => d.min < d.max, { message: "min must be below max", path: ["max"] }),
  z.object({ kind: z.literal("categorical"), values: z.array(z.json()).min(2).max(50) }).strict(),
]);
export type FactorDomain = z.infer<typeof FactorDomain>;

/**
 * How Monte Carlo draws an uncertain factor, inside its domain. `uniform` over the domain (or its
 * values); `triangular` with a mode; `normal`, truncated to the domain by rejection-free inversion.
 * Categorical factors take only `uniform`.
 */
const InputDistribution = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("uniform") }).strict(),
  z.object({ kind: z.literal("triangular"), mode: finite }).strict(),
  z.object({ kind: z.literal("normal"), mean: finite, sd: finite.positive() }).strict(),
]);
export type InputDistribution = z.infer<typeof InputDistribution>;

/** One model field a study varies, written as a patch on `objectId` at `path`. */
export const Factor = z
  .object({
    id: FactorId,
    objectId: ObjectId,
    path: z.array(z.string().min(1)).min(1),
    domain: FactorDomain,
    /** Monte Carlo and calibration (prior): how the factor is drawn. Default uniform. */
    distribution: InputDistribution.default({ kind: "uniform" }),
  })
  .strict()
  .refine((f) => f.path[0] !== "id" && f.path[0] !== "kind", {
    message: "factors cannot change an object's id or kind",
    path: ["path"],
  })
  .refine((f) => f.domain.kind !== "categorical" || f.distribution.kind === "uniform", {
    message: "a categorical factor is drawn uniformly over its values",
    path: ["distribution"],
  })
  .refine(
    (f) =>
      f.domain.kind === "categorical" ||
      f.distribution.kind !== "triangular" ||
      (f.distribution.mode >= f.domain.min && f.distribution.mode <= f.domain.max),
    { message: "the mode must lie inside the domain", path: ["distribution", "mode"] },
  );
export type Factor = z.infer<typeof Factor>;
export type FactorInput = z.input<typeof Factor>;

export const PrecisionTarget = z.discriminatedUnion("kind", [
  /** Half-width at most `value` times |mean| (Law's relative precision). */
  z.object({ kind: z.literal("relative"), value: z.number().gt(0).max(0.5) }).strict(),
  /** Half-width at most `value`, in the metric's unit. */
  z.object({ kind: z.literal("absolute"), value: finite.positive() }).strict(),
]);
export type PrecisionTarget = z.infer<typeof PrecisionTarget>;

const CalibrationTarget = z
  .object({
    metric: MetricRef,
    /** The observed value the model should reproduce (the replication mean). */
    observed: finite,
    /** Divides the residual so targets in different units weigh alike. Default |observed|, or 1 at 0. */
    scale: finite.positive().optional(),
  })
  .strict();
export type CalibrationTarget = z.infer<typeof CalibrationTarget>;

export const StudyMethod = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("sweep"),
      design: z.discriminatedUnion("kind", [
        /** Full factorial over `levels` evenly spaced values per factor (categorical: all values). */
        z
          .object({ kind: z.literal("grid"), levels: z.number().int().min(2).max(20).default(3) })
          .strict(),
        /** Latin hypercube: `points` points, each factor's range cut in `points` strata. */
        z.object({ kind: z.literal("lhs"), points: z.number().int().min(2).max(1000) }).strict(),
      ]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("monteCarlo"),
      /** Outer samples of the uncertain factors; each runs `replications` inner replications. */
      samples: z.number().int().min(2).max(1000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("morris"),
      trajectories: z.number().int().min(4).max(100).default(10),
      /** Grid levels per factor; even, so the step is levels / (2 (levels − 1)). */
      levels: z
        .number()
        .int()
        .min(4)
        .max(16)
        .refine((p) => p % 2 === 0, "levels must be even")
        .default(4),
    })
    .strict(),
  z
    .object({
      kind: z.literal("sobol"),
      /** N in the Saltelli design: N (d + 2) points for d factors. */
      baseSamples: z.number().int().min(16).max(512).default(64),
      /** Bootstrap resamples for the 95% intervals of the indices. */
      bootstrap: z.number().int().min(100).max(2000).default(500),
    })
    .strict(),
  z
    .object({
      kind: z.literal("optimize"),
      objective: Objective,
      constraints: z.array(Constraint).max(10).default([]),
      /** Most design points the search evaluates (each with `replications` replications). */
      maxPoints: z.number().int().min(10).max(1000).default(200),
      /** Candidates per CMA-ES generation; default 4 + floor(3 ln d). */
      populationSize: z.number().int().min(4).max(100).optional(),
      /**
       * Most replications per point the search may average when noise starts deciding its ranking
       * (uncertainty handling after Hansen et al. 2009). It starts at the study's `replications`;
       * default 4 × replications, at most 200. Set it to `replications` to keep them fixed.
       */
      searchReplications: z.number().int().min(1).max(200).optional(),
      /** Ranking and selection among the best points found (Kim and Nelson's KN procedure). */
      selection: z
        .object({
          finalists: z.number().int().min(2).max(10).default(5),
          /** Smallest difference in the objective worth detecting, in the metric's unit. */
          indifferenceZone: finite.positive(),
          /** 1 − probability of correct selection guaranteed outside the indifference zone. */
          alpha: z.number().min(0.01).max(0.2).default(0.05),
          /** Most replications per finalist before KN stops without a selection. */
          maxReplications: z.number().int().min(10).max(2000).default(200),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("calibrate"),
      targets: z.array(CalibrationTarget).min(1).max(20),
      /** Accepted particles per generation (ABC population Monte Carlo). */
      particles: z.number().int().min(20).max(200).default(50),
      generations: z.number().int().min(1).max(10).default(4),
      /** Fraction of each generation's proposals kept; proposals = particles / acceptRate. */
      acceptRate: z.number().min(0.1).max(0.9).default(0.5),
    })
    .strict(),
  z
    .object({
      kind: z.literal("precision"),
      /** Arms besides the scenario; all run the same seeds in lockstep. */
      candidates: z.array(Candidate).max(20).default([]),
      target: PrecisionTarget,
      /** Replications before the first check (Law recommends at least 10). */
      initialReplications: z.number().int().min(5).max(100).default(10),
      maxReplications: z.number().int().min(5).max(10_000).default(200),
    })
    .strict(),
]);
export type StudyMethod = z.infer<typeof StudyMethod>;
export type StudyMethodKind = StudyMethod["kind"];

/** Values a grid takes on a factor: every category, at most every integer, else `levels`. */
export function gridLevels(domain: FactorDomain, levels: number): number {
  if (domain.kind === "categorical") return domain.values.length;
  if (domain.kind === "integer") return Math.min(levels, domain.max - domain.min + 1);
  return levels;
}

/** Design points a method evaluates, before any adaptive replications. */
export function studyPoints(method: StudyMethod, factors: readonly Factor[]): number {
  const d = factors.length;
  switch (method.kind) {
    case "sweep": {
      const design = method.design;
      if (design.kind === "lhs") return design.points;
      return factors.reduce((n, f) => n * gridLevels(f.domain, design.levels), 1);
    }
    case "monteCarlo":
      return method.samples;
    case "morris":
      return method.trajectories * (d + 1);
    case "sobol":
      return method.baseSamples * (d + 2);
    case "optimize":
      return method.maxPoints;
    case "calibrate":
      return method.generations * Math.ceil(method.particles / method.acceptRate);
    case "precision":
      return method.candidates.length + 1;
  }
}

/** Most replications per point an optimization search may adapt up to. */
export function searchCeiling(
  method: { readonly searchReplications?: number | undefined },
  replications: number,
): number {
  return method.searchReplications ?? Math.min(200, 4 * replications);
}

export const StudyDefinition = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(4000).optional(),
    /** Scenario every design point starts from. */
    scenario: ScenarioRef.default("baseline"),
    factors: z.array(Factor).max(20).default([]),
    method: StudyMethod,
    horizon: PositiveDuration,
    warmup: Duration.default({ value: 0, unit: "s" }),
    /** Replications per design point (precision: ignored; it starts at initialReplications). */
    replications: z.number().int().min(1).max(1000).default(5),
    /** Replication i of every point uses seed baseSeed + i (common random numbers). */
    baseSeed: Seed.default(1),
    /** Seeds the design itself (sampling, search); the same value gives the same points. */
    designSeed: Seed.default(1),
    /** Metrics to report. Objective, constraint and target metrics are always reported. */
    metrics: z.array(MetricRef).max(50).default([]),
  })
  .strict()
  .superRefine((d, ctx) => {
    const ids = new Set<string>();
    d.factors.forEach((f, i) => {
      if (ids.has(f.id))
        ctx.addIssue({
          code: "custom",
          path: ["factors", i, "id"],
          message: `duplicate factor id "${f.id}"`,
        });
      ids.add(f.id);
    });
    const m = d.method;
    if (m.kind !== "precision" && d.factors.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["factors"],
        message: `a ${m.kind} study needs at least one factor`,
      });
    }
    if (m.kind === "precision" && d.factors.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["factors"],
        message: "a precision study varies no factors; list arms as candidates",
      });
    }
    if (
      (m.kind === "sobol" || m.kind === "morris") &&
      d.factors.some((f) => f.domain.kind === "categorical")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["factors"],
        message: `${m.kind} needs ordered factors (continuous or integer)`,
      });
    }
    const tracked =
      d.metrics.length +
      (m.kind === "optimize" ? 1 : 0) +
      (m.kind === "calibrate" ? m.targets.length : 0);
    if (tracked === 0) {
      ctx.addIssue({ code: "custom", path: ["metrics"], message: "track at least one metric" });
    }
    const points = studyPoints(m, d.factors);
    if (points > MAX_EXPERIMENT_CANDIDATES) {
      ctx.addIssue({
        code: "custom",
        path: ["method"],
        message: `the ${m.kind} design has ${points} points, above the limit of ${MAX_EXPERIMENT_CANDIDATES}; use fewer factors, samples or levels`,
      });
    }
    if (m.kind === "optimize" && searchCeiling(m, d.replications) < d.replications) {
      ctx.addIssue({
        code: "custom",
        path: ["method", "searchReplications"],
        message: "searchReplications must be at least the study's replications",
      });
    }
    // A re-evaluated point runs twice its depth, so an adaptive search costs at most 2 × ceiling.
    const perPoint =
      m.kind === "precision"
        ? m.maxReplications
        : m.kind === "optimize"
          ? 2 * searchCeiling(m, d.replications)
          : d.replications;
    const extra = m.kind === "optimize" ? m.selection.finalists * m.selection.maxReplications : 0;
    if (points * perPoint + extra > MAX_EXPERIMENT_RUNS) {
      ctx.addIssue({
        code: "custom",
        path: ["replications"],
        message: `the study may need ${points * perPoint + extra} replication runs, above the limit of ${MAX_EXPERIMENT_RUNS}; reduce points or replications`,
      });
    }
    if (m.kind === "precision" && m.maxReplications < m.initialReplications) {
      ctx.addIssue({
        code: "custom",
        path: ["method", "maxReplications"],
        message: "maxReplications must be at least initialReplications",
      });
    }
  });
export type StudyDefinition = z.infer<typeof StudyDefinition>;
export type StudyDefinitionInput = z.input<typeof StudyDefinition>;

// ------------------------------------------------------------------ analysis

const Interval = z.object({ lower: finite, upper: finite }).strict();
export type Interval = z.infer<typeof Interval>;

/** A design point: the arm that ran it and the factor values it set. */
export const StudyPoint = z
  .object({ arm: ScenarioRef, values: z.record(FactorId, z.json()) })
  .strict();
export type StudyPoint = z.infer<typeof StudyPoint>;

/** Counts in bins [edges[i], edges[i + 1]); the last bin includes its upper edge. */
export const Histogram = z
  .object({
    edges: z.array(finite).min(2),
    counts: z.array(z.number().int().nonnegative()).min(1),
  })
  .strict()
  .refine((h) => h.edges.length === h.counts.length + 1, "edges must be one longer than counts");
export type Histogram = z.infer<typeof Histogram>;

const SweepAnalysis = z
  .object({
    kind: z.literal("sweep"),
    design: z.enum(["grid", "lhs"]),
    points: z.array(StudyPoint),
  })
  .strict();

const MonteCarloOutput = z
  .object({
    metric: z.string(),
    /** Mean over every inner replication of every sample, Student-t over the sample means. */
    mean: Estimate,
    /** Quantiles of the per-sample means (Hyndman and Fan type 7). */
    quantiles: z.array(z.object({ p: z.number().min(0).max(1), value: finite }).strict()),
    histogram: Histogram.nullable(),
    /**
     * One-way random-effects decomposition: total = parameter + noise. `parameter` is the
     * between-sample variance less the noise share of it, floored at 0; `parameterShare`
     * is parameter / total, null when total is 0 or inner replications are below 2.
     */
    variance: z
      .object({
        total: finite.nonnegative(),
        parameter: finite.nonnegative(),
        noise: finite.nonnegative(),
        parameterShare: z.number().min(0).max(1).nullable(),
      })
      .strict(),
  })
  .strict();

const MonteCarloAnalysis = z
  .object({
    kind: z.literal("monteCarlo"),
    points: z.array(StudyPoint),
    outputs: z.array(MonteCarloOutput),
  })
  .strict();

const MorrisAnalysis = z
  .object({
    kind: z.literal("morris"),
    points: z.array(StudyPoint),
    /** Step in the unit cube, levels / (2 (levels − 1)). */
    delta: z.number().positive(),
    effects: z.array(
      z
        .object({
          metric: z.string(),
          factors: z.array(
            z
              .object({
                factor: FactorId,
                /** Mean absolute elementary effect (Campolongo et al. 2007), per unit of the factor's range. */
                muStar: finite.nonnegative(),
                /** 95% bootstrap interval over trajectories. */
                muStarCi: Interval,
                mu: finite,
                sigma: finite.nonnegative(),
                rank: z.number().int().positive(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

const SobolAnalysis = z
  .object({
    kind: z.literal("sobol"),
    points: z.array(StudyPoint),
    baseSamples: z.number().int().positive(),
    indices: z.array(
      z
        .object({
          metric: z.string(),
          outputVariance: finite.nonnegative(),
          factors: z.array(
            z
              .object({
                factor: FactorId,
                /** First-order index, Saltelli et al. (2010) estimator. */
                first: finite,
                firstCi: Interval,
                /** Total-effect index, Jansen (1999) estimator. */
                total: finite,
                totalCi: Interval,
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

const SelectionOutcome = z.enum(["selected", "budget-exhausted", "no-feasible"]);

const OptimizeAnalysis = z
  .object({
    kind: z.literal("optimize"),
    points: z.array(StudyPoint),
    search: z
      .object({
        method: z.literal("cma-es-margin"),
        generations: z.number().int().nonnegative(),
        populationSize: z.number().int().positive(),
        evaluated: z.number().int().nonnegative(),
        /** Most replications per point the uncertainty handling reached, and its ceiling. */
        deepest: z.number().int().positive(),
        ceiling: z.number().int().positive(),
      })
      .strict(),
    /** Best feasible-first point after each generation, by its sample mean. */
    history: z.array(
      z
        .object({ generation: z.number().int().nonnegative(), arm: ScenarioRef, mean: finite })
        .strict(),
    ),
    selection: z
      .object({
        method: z.literal("kn"),
        alpha: z.number(),
        indifferenceZone: finite.positive(),
        finalists: z.array(ScenarioRef),
        outcome: SelectionOutcome,
        selected: ScenarioRef.nullable(),
        /** The selected point's factor values. */
        selectedValues: z.record(FactorId, z.json()).nullable(),
        /**
         * Points left out of selection because they gave the same objective value on every seed as
         * a better-ranked finalist (they behave identically), keyed by that finalist.
         */
        duplicates: z.record(z.string(), z.array(ScenarioRef)),
        /** Finalists still in contention when KN stopped (one when it selected). */
        survivors: z.array(ScenarioRef),
        /** Replications each finalist ran during selection. */
        replications: z.record(z.string(), z.number().int().nonnegative()),
      })
      .strict(),
  })
  .strict();

const CalibrateAnalysis = z
  .object({
    kind: z.literal("calibrate"),
    points: z.array(StudyPoint),
    distance: z.string(),
    generations: z.array(
      z
        .object({
          generation: z.number().int().nonnegative(),
          /** Largest accepted distance. */
          epsilon: finite.nonnegative(),
          proposals: z.number().int().positive(),
          accepted: z.number().int().nonnegative(),
        })
        .strict(),
    ),
    posterior: z.array(
      z
        .object({
          factor: FactorId,
          mean: finite,
          sd: finite.nonnegative(),
          /** Weighted 2.5%, 50% and 97.5% quantiles of the final particles. */
          q025: finite,
          q500: finite,
          q975: finite,
          priorSd: finite.nonnegative(),
          /** False when the posterior sd is above 0.7 of the prior sd: the data barely constrain it. */
          identified: z.boolean(),
        })
        .strict(),
    ),
    best: z
      .object({
        arm: ScenarioRef,
        distance: finite.nonnegative(),
        residuals: z.array(
          z.object({ metric: z.string(), observed: finite, simulated: finite }).strict(),
        ),
      })
      .strict()
      .nullable(),
  })
  .strict();

const PrecisionAnalysis = z
  .object({
    kind: z.literal("precision"),
    target: PrecisionTarget,
    /** Replications every arm ran. */
    replications: z.number().int().nonnegative(),
    met: z.boolean(),
    checks: z.array(
      z
        .object({
          arm: ScenarioRef,
          metric: z.string(),
          halfWidth: finite.nonnegative().nullable(),
          required: finite.nonnegative().nullable(),
          met: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict();

export const StudyAnalysis = z.discriminatedUnion("kind", [
  SweepAnalysis,
  MonteCarloAnalysis,
  MorrisAnalysis,
  SobolAnalysis,
  OptimizeAnalysis,
  CalibrateAnalysis,
  PrecisionAnalysis,
]);
export type StudyAnalysis = z.infer<typeof StudyAnalysis>;
export type StudyAnalysisOf<K extends StudyMethodKind> = Extract<StudyAnalysis, { kind: K }>;

/** What a study did, what it found and how sure it is, stored with its experiment result. */
export const StudyRecord = z
  .object({
    definition: StudyDefinition,
    analysis: StudyAnalysis,
    /** One paragraph in the verdict style: method, budget, finding and its uncertainty. */
    statement: z.string(),
    budget: z
      .object({ points: z.number().int().nonnegative(), runs: z.number().int().nonnegative() })
      .strict(),
    /** Sources of the method, as cited in docs/experiments-methods.md. */
    references: z.array(z.string()).min(1),
  })
  .strict();
export type StudyRecord = z.infer<typeof StudyRecord>;
