import { z } from "zod";
import { exp, log } from "./det-math.ts";
import { TimeUnit } from "./units.ts";

/**
 * Time distributions. Every parameter is a non-negative number in `unit`, so a
 * sample can never be negative and nothing is silently clipped.
 */
const v = z.number().finite().nonnegative();

export const ConstantDistribution = z
  .object({ kind: z.literal("constant"), value: v, unit: TimeUnit })
  .strict();

export const UniformDistribution = z
  .object({ kind: z.literal("uniform"), min: v, max: v, unit: TimeUnit })
  .strict()
  .refine((d) => d.min < d.max, { message: "uniform requires min < max", path: ["max"] });

export const TriangularDistribution = z
  .object({ kind: z.literal("triangular"), min: v, mode: v, max: v, unit: TimeUnit })
  .strict()
  .refine((d) => d.min < d.max, { message: "triangular requires min < max", path: ["max"] })
  .refine((d) => d.min <= d.mode && d.mode <= d.max, {
    message: "triangular requires min <= mode <= max",
    path: ["mode"],
  });

export const ExponentialDistribution = z
  .object({ kind: z.literal("exponential"), mean: z.number().finite().positive(), unit: TimeUnit })
  .strict();

const positive = z.number().finite().positive();

/**
 * Lognormal, stored as the mean and standard deviation of the duration itself
 * (both > 0, in `unit`), so changing the unit scales them linearly.
 */
export const LognormalDistribution = z
  .object({ kind: z.literal("lognormal"), mean: positive, sd: positive, unit: TimeUnit })
  .strict();

/**
 * Lognormal as accepted at the boundary: either the canonical `{ mean, sd }` or
 * `{ mu, sigma }`, the parameters of the underlying normal (mu is the mean of
 * ln(value in `unit`)). The log-space form is normalised to mean = exp(mu + sigma²/2),
 * sd = mean·sqrt(exp(sigma²) − 1), so stored projects only ever hold mean and sd.
 */
const LognormalInput = z
  .object({
    kind: z.literal("lognormal"),
    mean: positive.optional(),
    sd: positive.optional(),
    mu: z.number().finite().optional(),
    sigma: positive.optional(),
    unit: TimeUnit,
  })
  .strict()
  .meta({ oneOf: [{ required: ["mean", "sd"] }, { required: ["mu", "sigma"] }] })
  .transform(({ mean, sd, mu, sigma, unit }, ctx) => {
    const fail = (path: string, message: string) => {
      ctx.addIssue({ code: "custom", message, path: [path] });
      return z.NEVER;
    };
    const either = "lognormal takes either mean and sd, or mu and sigma";
    if (mu === undefined && sigma === undefined) {
      if (mean === undefined || sd === undefined)
        return fail(mean === undefined ? "mean" : "sd", either);
      return { kind: "lognormal" as const, mean, sd, unit };
    }
    if (mean !== undefined || sd !== undefined) return fail("mu", either);
    if (mu === undefined || sigma === undefined)
      return fail(mu === undefined ? "mu" : "sigma", either);
    const m = exp(mu + (sigma * sigma) / 2);
    const s = m * Math.sqrt(expm1(sigma * sigma));
    if (!(Number.isFinite(s) && m > 0)) {
      return fail("mu", "lognormal mu and sigma give a mean or sd too large to represent");
    }
    return { kind: "lognormal" as const, mean: m, sd: s, unit };
  })
  .pipe(LognormalDistribution);

/** exp(x) − 1 without cancellation for small x (Kahan's trick), from DetMath exp/log. */
function expm1(x: number): number {
  const u = exp(x);
  if (u === 1) return x;
  const um1 = u - 1;
  if (um1 === -1) return -1;
  return (um1 * x) / log(u);
}

/** Largest Erlang phase count: k draws per sample, so this caps the cost of one sample. */
export const MAX_ERLANG_PHASES = 1000;

/**
 * Erlang: the sum of `k` independent exponential phases with total mean `mean`
 * (in `unit`). Textbook/Ciw rate per phase is k / mean; k = 1 is exponential.
 */
export const ErlangDistribution = z
  .object({
    kind: z.literal("erlang"),
    k: z.number().int().min(1).max(MAX_ERLANG_PHASES),
    mean: positive,
    unit: TimeUnit,
  })
  .strict();

/** Discrete empirical sampling: draws one of `values`, with optional relative `weights`. */
export const EmpiricalDistribution = z
  .object({
    kind: z.literal("empirical"),
    values: z.array(v).min(1),
    weights: z.array(z.number().finite().positive()).min(1).optional(),
    unit: TimeUnit,
  })
  .strict()
  .refine((d) => d.weights === undefined || d.weights.length === d.values.length, {
    message: "weights must have one entry per value",
    path: ["weights"],
  });

export const Distribution = z
  .discriminatedUnion("kind", [
    ConstantDistribution,
    UniformDistribution,
    TriangularDistribution,
    ExponentialDistribution,
    LognormalInput,
    ErlangDistribution,
    EmpiricalDistribution,
  ])
  .meta({ id: "Distribution" });
export type Distribution = z.infer<typeof Distribution>;
export type DistributionKind = Distribution["kind"];
