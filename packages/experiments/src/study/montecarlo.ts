import type { StudyAnalysisOf } from "@torvel/contracts";
import { estimate, quantiles } from "../stats/estimate.ts";
import { histogram } from "../stats/histogram.ts";

export type MonteCarloSummary = Omit<StudyAnalysisOf<"monteCarlo">["outputs"][number], "metric">;

/** Quantiles reported for the distribution of per-sample means. */
const MONTE_CARLO_QUANTILES = [0.05, 0.25, 0.5, 0.75, 0.95] as const;

const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const variance = (xs: readonly number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((s, x) => s + (x - m) * (x - m), 0) / (xs.length - 1);
};

/**
 * Output of a two-level Monte Carlo study: `samples[i]` holds the inner replication values of
 * outer parameter sample i. The spread splits as in a one-way random-effects model (Searle,
 * Casella & McCulloch 1992, ch. 3; for simulation input uncertainty, Song, Nelson & Pegden
 * 2014): noise = mean within-sample variance; parameter = var(sample means) − noise · mean(1/Rᵢ),
 * floored at 0 (the sample means' variance also carries noise/Rᵢ); total = parameter + noise.
 * Without two inner replications in every sample the noise is unknown: it is reported as 0, all
 * spread as parameter, and parameterShare is null.
 */
export function monteCarloOutput(samples: readonly (readonly number[])[]): MonteCarloSummary {
  const used = samples.filter((s) => s.length > 0);
  const means = used.map(mean);
  const between = variance(means);
  const noiseKnown = used.length > 0 && used.every((s) => s.length >= 2);
  const noise = noiseKnown ? mean(used.map(variance)) : 0;
  const parameter = noiseKnown
    ? Math.max(0, between - noise * mean(used.map((s) => 1 / s.length)))
    : between;
  const total = parameter + noise;
  return {
    mean: estimate(means),
    quantiles: quantiles(means, MONTE_CARLO_QUANTILES)?.points ?? [],
    histogram: histogram(means),
    variance: {
      total,
      parameter,
      noise,
      parameterShare: noiseKnown && total > 0 ? parameter / total : null,
    },
  };
}
