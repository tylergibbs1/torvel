import type { Tolerance } from "../oracle/equivalence.ts";
import type { AnalyticCheck, AnalyticMetric } from "../types.ts";

/** A check whose true value comes from a textbook formula. */
export const closedForm = (
  metric: AnalyticMetric,
  trueValue: number,
  tolerance: Tolerance,
): AnalyticCheck => ({ metric, trueValue, tolerance, source: "closed-form" });

/** A check whose true value comes from solving the model's Markov chain (src/oracle). */
export const ctmc = (
  metric: AnalyticMetric,
  trueValue: number,
  tolerance: Tolerance,
): AnalyticCheck => ({ metric, trueValue, tolerance, source: "ctmc" });
