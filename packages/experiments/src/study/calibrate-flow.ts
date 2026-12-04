import { type FactorDomain, metricKey, type StudyAnalysisOf } from "@torvel/contracts";
import { abcPmc, posteriorSummary } from "./abc.ts";
import { fmt, type MethodOutcome, runPoints, type StudyContext, studyPointsOf } from "./context.ts";
import { factorPrior } from "./distributions.ts";
import { REFERENCES } from "./references.ts";
import { rngFor } from "./rng.ts";

/** Posterior spread above this fraction of the prior's means the data barely constrain a factor. */
const IDENTIFIED_RATIO = 0.7;

/**
 * Unit coordinate to factor units, linearly: continuous over [min, max]; integer over
 * [min − ½, max + ½] (each integer owns one cell); categorical as the category index.
 */
function unitMap(domain: FactorDomain): { offset: number; scale: number } {
  switch (domain.kind) {
    case "continuous":
      return { offset: domain.min, scale: domain.max - domain.min };
    case "integer":
      return { offset: domain.min - 0.5, scale: domain.max - domain.min + 1 };
    case "categorical":
      return { offset: -0.5, scale: domain.values.length };
  }
}

/**
 * ABC population Monte Carlo: each proposal runs the study's replications and its distance is the
 * root mean square of the scaled residuals of the replication means against the observed values.
 */
export async function calibrate(ctx: StudyContext<"calibrate">): Promise<MethodOutcome> {
  const { factors, method, designSeed, replications } = ctx.definition;
  const targets = method.targets.map((t) => ({
    key: metricKey(t.metric),
    observed: t.observed,
    scale: t.scale ?? (t.observed === 0 ? 1 : Math.abs(t.observed)),
  }));
  const distanceOf = (arm: number): number => {
    let sum = 0;
    for (const t of targets) {
      const m = ctx.runner.mean(arm, t.key);
      if (m === null) return Number.POSITIVE_INFINITY;
      const r = (m - t.observed) / t.scale;
      sum += r * r;
    }
    return Math.sqrt(sum / targets.length);
  };
  const prior = factorPrior(factors);
  const evaluated: number[] = [];
  const pointArm = new Map<string, number>();
  const result = await abcPmc({
    prior,
    dim: factors.length,
    particles: method.particles,
    generations: method.generations,
    acceptRate: method.acceptRate,
    rng: rngFor(designSeed, "abc"),
    simulate: async (points) => {
      if (ctx.runner.cancelled) return points.map(() => Number.POSITIVE_INFINITY);
      const arms = await runPoints(ctx, points);
      evaluated.push(...arms);
      for (const [i, p] of points.entries()) pointArm.set(p.join(","), arms[i] as number);
      return arms.map(distanceOf);
    },
  });
  const summary = posteriorSummary(
    result.particles,
    factors.length,
    prior,
    rngFor(designSeed, "abc-prior"),
  );
  const posterior = factors.map((f, j) => {
    const s = summary[j];
    const { offset, scale } = unitMap(f.domain);
    const at = (u: number) => offset + u * scale;
    return {
      factor: f.id,
      mean: s === undefined ? 0 : at(s.mean),
      sd: s === undefined ? 0 : s.sd * scale,
      q025: s === undefined ? 0 : at(s.q025),
      q500: s === undefined ? 0 : at(s.q500),
      q975: s === undefined ? 0 : at(s.q975),
      priorSd: s === undefined ? 0 : s.priorSd * scale,
      identified: s !== undefined && s.priorSd > 0 && s.sd <= IDENTIFIED_RATIO * s.priorSd,
    };
  });
  const closest = result.particles.toSorted((a, b) => a.distance - b.distance)[0];
  const bestArm = closest === undefined ? undefined : pointArm.get(closest.point.join(","));
  const best: StudyAnalysisOf<"calibrate">["best"] =
    closest === undefined || bestArm === undefined || !Number.isFinite(closest.distance)
      ? null
      : {
          arm: ctx.runner.arms[bestArm]?.id ?? "baseline",
          distance: closest.distance,
          residuals: targets
            .map((t) => ({
              metric: t.key,
              observed: t.observed,
              simulated: ctx.runner.mean(bestArm, t.key) ?? Number.NaN,
            }))
            .filter((r) => Number.isFinite(r.simulated)),
        };
  const last = result.generations.at(-1);
  const post = posterior
    .map(
      (p) =>
        `${p.factor} ${fmt(p.mean)} (95% credible ${fmt(p.q025)} to ${fmt(p.q975)})${p.identified ? "" : " — not identified: the targets barely narrow it from its prior"}`,
    )
    .join("; ");
  const fit =
    best === null
      ? "No proposal produced every target metric."
      : `Closest point ${best.arm}: ${best.residuals.map((r) => `${r.metric} ${fmt(r.simulated)} vs observed ${fmt(r.observed)}`).join(", ")}.`;
  return {
    analysis: {
      kind: "calibrate",
      points: studyPointsOf(ctx, evaluated),
      distance: "root mean square of (replication mean − observed) / scale over the targets",
      generations: result.generations,
      posterior,
      best,
    },
    statement: `ABC population Monte Carlo calibration: ${result.generations.length} generations of ${Math.ceil(method.particles / method.acceptRate)} proposals × ${replications} replications, keeping the ${method.particles} closest each time${last === undefined ? "" : ` (final tolerance ${fmt(last.epsilon)})`}. Approximate posterior: ${post}. ${fit} The posterior is approximate: it conditions on distance ≤ tolerance, not on an exact match, and it is only as good as the prior ranges and the targets chosen.`,
    references: [REFERENCES.abcPmc, REFERENCES.abcSmc],
  };
}
