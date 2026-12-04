import type { StudyAnalysisOf } from "@torvel/contracts";
import { estimate } from "../stats/estimate.ts";
import {
  type BaseContext,
  fmt,
  type MethodOutcome,
  runPoints,
  type StudyContext,
  studyPointsOf,
} from "./context.ts";
import { factorPositions, gridDesign, lhsDesign } from "./design.ts";
import { monteCarloDesign } from "./distributions.ts";
import { monteCarloOutput } from "./montecarlo.ts";
import { morrisDesign, morrisEffects } from "./morris.ts";
import { REFERENCES } from "./references.ts";
import { rngFor } from "./rng.ts";
import { sobolDesign, sobolIndices } from "./sobol.ts";

/** Parameter sweep: a full factorial grid or a Latin hypercube, each point with CRN replications. */
export async function sweep(ctx: StudyContext<"sweep">): Promise<MethodOutcome> {
  const { factors, method, designSeed, replications } = ctx.definition;
  const design = method.design;
  const points =
    design.kind === "grid"
      ? gridDesign(factors, design.levels)
      : lhsDesign(factors.length, design.points, rngFor(designSeed, "lhs"));
  const arms = await runPoints(ctx, points);
  const how =
    design.kind === "grid"
      ? `Full factorial grid (${design.levels} levels per ordered factor, every category)`
      : `Latin hypercube of ${design.points} points (one point per stratum of each factor)`;
  return {
    analysis: { kind: "sweep", design: design.kind, points: studyPointsOf(ctx, arms) },
    statement: `${how} over ${factors.length} factor${factors.length === 1 ? "" : "s"}, ${arms.length} points × ${replications} replications. Each point's mean carries a 95% Student-t interval over its replications; points share seeds, so their differences are paired. A sweep names no winner: use an optimize study (or experiment.run on chosen points) to select one with a statistical guarantee.`,
    references: design.kind === "lhs" ? [REFERENCES.lhs, REFERENCES.crn] : [REFERENCES.crn],
  };
}

/** Two-level Monte Carlo: outer samples of uncertain factors, inner replications each. */
export async function monteCarlo(ctx: StudyContext<"monteCarlo">): Promise<MethodOutcome> {
  const { factors, method, designSeed, replications } = ctx.definition;
  const points = monteCarloDesign(factors, method.samples, rngFor(designSeed, "montecarlo"));
  const arms = await runPoints(ctx, points);
  const outputs = ctx.keys.map((metric) => ({
    metric,
    ...monteCarloOutput(arms.map((a) => ctx.runner.present(a, metric))),
  }));
  const first = outputs[0];
  let finding = "";
  if (first !== undefined && first.mean.kind === "interval") {
    const q = (p: number) => first.quantiles.find((x) => x.p === p)?.value;
    const lo = q(0.05);
    const hi = q(0.95);
    finding = ` ${first.metric}: mean ${fmt(first.mean.mean)} (95% CI ${fmt(first.mean.ci.lower)} to ${fmt(first.mean.ci.upper)})`;
    if (lo !== undefined && hi !== undefined)
      finding += `; 90% of the sampled parameter sets give a mean between ${fmt(lo)} and ${fmt(hi)}`;
    finding +=
      first.variance.parameterShare === null
        ? ". With fewer than two inner replications the spread cannot be split between parameters and simulation noise."
        : `. Parameter uncertainty explains about ${Math.round(first.variance.parameterShare * 100)}% of the output variance, simulation noise the rest (one-way random-effects split).`;
  }
  return {
    analysis: { kind: "monteCarlo", points: studyPointsOf(ctx, arms), outputs },
    statement: `Monte Carlo over ${factors.length} uncertain factor${factors.length === 1 ? "" : "s"}: ${method.samples} parameter samples from their stated distributions × ${replications} inner replications.${finding}`,
    references: [REFERENCES.varianceComponents, REFERENCES.tInterval],
  };
}

/** Morris elementary-effects screening on the arm means. */
export async function morris(ctx: StudyContext<"morris">): Promise<MethodOutcome> {
  const { factors, method, designSeed, replications } = ctx.definition;
  const design = morrisDesign(
    factors.length,
    method.trajectories,
    method.levels,
    rngFor(designSeed, "morris"),
  );
  const arms = await runPoints(ctx, design.points);
  const ids = factors.map((f) => f.id);
  const positions = design.points.map((p) => factorPositions(factors, p));
  const effects = ctx.keys.map((metric) => ({
    metric,
    factors: morrisEffects(
      positions,
      arms.map((a) => ctx.runner.mean(a, metric)),
      ids,
      rngFor(designSeed, `morris-bootstrap-${metric}`),
    ).map((e) => ({ ...e })),
  }));
  const first = effects[0];
  const ranked = first?.factors.toSorted((a, b) => a.rank - b.rank) ?? [];
  const list = ranked
    .slice(0, 5)
    .map(
      (e) =>
        `${e.factor} (μ* ${fmt(e.muStar)}, 95% CI ${fmt(e.muStarCi.lower)} to ${fmt(e.muStarCi.upper)})`,
    )
    .join(", ");
  const analysis: StudyAnalysisOf<"morris"> = {
    kind: "morris",
    points: studyPointsOf(ctx, arms),
    delta: design.delta,
    effects,
  };
  return {
    analysis,
    statement: `Morris screening: ${method.trajectories} trajectories × ${factors.length + 1} points × ${replications} replications, ${method.levels} levels.${first ? ` On ${first.metric}, factors by μ* (mean absolute elementary effect per full range of the factor): ${list}.` : ""} Factors whose μ* intervals overlap are not separated. A large σ next to μ* signals interaction or non-linearity. Screening ranks influence; it does not measure shares of variance (use a sobol study for that).`,
    references: [REFERENCES.morris, REFERENCES.muStar],
  };
}

/** Variance-based sensitivity: Saltelli design, first-order and total-effect indices. */
export async function sobol(ctx: StudyContext<"sobol">): Promise<MethodOutcome> {
  const { factors, method, designSeed, replications } = ctx.definition;
  const d = factors.length;
  const n = method.baseSamples;
  const points = sobolDesign(d, n, rngFor(designSeed, "sobol"));
  const arms = await runPoints(ctx, points);
  const indices = ctx.keys.map((metric) => {
    const res = sobolIndices(
      d,
      n,
      arms.map((a) => ctx.runner.mean(a, metric)),
      method.bootstrap,
      rngFor(designSeed, `sobol-bootstrap-${metric}`),
    );
    return {
      metric,
      outputVariance: res.outputVariance,
      factors: res.factors.map((f, i) => ({ factor: factors[i]?.id ?? String(i), ...f })),
    };
  });
  const first = indices[0];
  let finding = "";
  if (first !== undefined) {
    const parts = first.factors
      .toSorted((a, b) => b.total - a.total)
      .map(
        (f) =>
          `${f.factor} S1 ${fmt(f.first)} [${fmt(f.firstCi.lower)}, ${fmt(f.firstCi.upper)}], ST ${fmt(f.total)} [${fmt(f.totalCi.lower)}, ${fmt(f.totalCi.upper)}]`,
      )
      .join("; ");
    const noise = noiseShare(ctx, arms, first.metric, first.outputVariance);
    finding = ` On ${first.metric} (95% bootstrap intervals): ${parts}.`;
    if (noise !== null)
      finding += ` Simulation noise in the point means is about ${Math.round(noise * 100)}% of the output variance; noise inflates total-effect indices, so raise replications if that share is large.`;
  }
  return {
    analysis: { kind: "sobol", points: studyPointsOf(ctx, arms), baseSamples: n, indices },
    statement: `Sobol indices from a Saltelli design: N = ${n} base samples, N(d + 2) = ${n * (d + 2)} points × ${replications} replications.${finding} First-order S1 is the share of output variance a factor explains alone; total ST adds its interactions.`,
    references: [REFERENCES.saltelli, REFERENCES.jansen],
  };
}

/** Variance of a point mean from noise (mean within-point variance / R) over the output variance. */
function noiseShare(
  ctx: BaseContext,
  arms: readonly number[],
  metric: string,
  total: number,
): number | null {
  if (total <= 0) return null;
  const within: number[] = [];
  for (const a of new Set(arms)) {
    const e = estimate(ctx.runner.present(a, metric));
    if (e.kind === "interval") within.push((e.stdDev * e.stdDev) / e.n);
  }
  if (within.length === 0) return null;
  return Math.min(1, within.reduce((s, x) => s + x, 0) / within.length / total);
}
