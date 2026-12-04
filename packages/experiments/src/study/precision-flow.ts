import type { PrecisionTarget, StudyAnalysisOf } from "@torvel/contracts";
import { estimate } from "../stats/estimate.ts";
import { type BaseContext, fmt, type MethodOutcome, type StudyContext } from "./context.ts";
import { REFERENCES } from "./references.ts";

type Check = StudyAnalysisOf<"precision">["checks"][number];

/**
 * Half-width an estimate must reach. Relative precision γ uses Law's adjusted γ/(1 + γ), so the
 * actual relative error of the mean is at most γ with the interval's confidence.
 */
function requiredHalfWidth(target: PrecisionTarget, mean: number): number {
  return target.kind === "absolute"
    ? target.value
    : (target.value / (1 + target.value)) * Math.abs(mean);
}

/**
 * Law's sequential procedure: run `initialReplications` on every arm, then add one replication to
 * all arms at a time (same seeds, so arms stay paired) until every tracked metric of every arm has
 * a 95% half-width at or below the target, or `maxReplications` is reached.
 */
export async function precision(ctx: StudyContext<"precision">): Promise<MethodOutcome> {
  const { method } = ctx.definition;
  for (const c of method.candidates) {
    ctx.runner.addCandidate({
      id: c.id,
      label: c.label ?? c.id,
      scenario: c.scenario,
      patches: c.patches,
    });
  }
  const arms = ctx.runner.arms.map((_, i) => i);
  let n = method.initialReplications;
  await ctx.runner.run(arms, 0, n);
  let checks = checksAt(ctx, arms, method.target);
  while (!checks.every((c) => c.met) && n < method.maxReplications && !ctx.runner.cancelled) {
    await ctx.runner.run(arms, n, n + 1);
    n++;
    checks = checksAt(ctx, arms, method.target);
  }
  const met = checks.every((c) => c.met);
  const goal =
    method.target.kind === "absolute"
      ? `a 95% half-width of at most ${fmt(method.target.value)}`
      : `a relative error of at most ${fmt(method.target.value * 100)}% (95% half-width ≤ ${fmt(method.target.value / (1 + method.target.value))} × |mean|)`;
  const worst = checks
    .filter((c) => !c.met)
    .map(
      (c) =>
        `${c.arm} ${c.metric}: half-width ${c.halfWidth === null ? "none" : fmt(c.halfWidth)} vs ${c.required === null ? "?" : fmt(c.required)}`,
    )
    .slice(0, 3)
    .join("; ");
  return {
    analysis: { kind: "precision", target: method.target, replications: n, met, checks },
    statement: met
      ? `Replications until every metric reaches ${goal}, adding one replication to all ${arms.length} arm${arms.length === 1 ? "" : "s"} at a time (Law's sequential procedure): met after ${n} replications. Sequential stopping can make the stated 95% slightly optimistic when the first stage is small; ${method.initialReplications} initial replications were used.`
      : `Replications until every metric reaches ${goal}: not met after ${n} replications${ctx.runner.cancelled ? " (cancelled)" : " (maxReplications)"}. Still short: ${worst}. Raise maxReplications or loosen the target.`,
    references: [REFERENCES.precision, REFERENCES.tInterval],
  };
}

function checksAt(ctx: BaseContext, arms: readonly number[], target: PrecisionTarget): Check[] {
  return arms.flatMap((a) =>
    ctx.keys.map((metric): Check => {
      const e = estimate(ctx.runner.present(a, metric));
      const arm = ctx.runner.arms[a]?.id ?? "baseline";
      if (e.kind !== "interval")
        return { arm, metric, halfWidth: null, required: null, met: false };
      const required = requiredHalfWidth(target, e.mean);
      return { arm, metric, halfWidth: e.ci.halfWidth, required, met: e.ci.halfWidth <= required };
    }),
  );
}
