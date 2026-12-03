import { z } from "zod";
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

export const Distribution = z.discriminatedUnion("kind", [
  ConstantDistribution,
  UniformDistribution,
  TriangularDistribution,
  ExponentialDistribution,
  EmpiricalDistribution,
]);
export type Distribution = z.infer<typeof Distribution>;
export type DistributionKind = Distribution["kind"];
