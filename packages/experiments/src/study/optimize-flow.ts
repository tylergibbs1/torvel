import {
  type Constraint,
  metricKey,
  type ScenarioRef,
  type StudyAnalysisOf,
  searchCeiling,
} from "@torvel/contracts";
import { checkConstraint } from "../feasibility.ts";
import { estimate } from "../stats/estimate.ts";
import { createCmaEs } from "./cmaes.ts";
import { fmt, type MethodOutcome, runPoints, type StudyContext, studyPointsOf } from "./context.ts";
import { coordinateKinds } from "./design.ts";
import { knSelect } from "./kn.ts";
import { REFERENCES } from "./references.ts";
import { rngFor } from "./rng.ts";
import { createUncertaintyHandler } from "./uncertainty.ts";

/** First-stage replications KN reuses from the search (at least the study's replications). */
const KN_FIRST_STAGE = 10;

/**
 * Search score of an arm, lower better: total relative violation of the constraints by their
 * point means first (Deb's feasibility rule: any feasible point beats any infeasible one), then
 * the objective. Arms with no data rank last.
 */
interface Score {
  readonly arm: number;
  readonly violation: number;
  readonly objective: number;
}

function score(ctx: StudyContext<"optimize">, arm: number): Score {
  const { objective, constraints } = ctx.definition.method;
  const value = ctx.runner.mean(arm, metricKey(objective.metric));
  if (value === null)
    return { arm, violation: Number.POSITIVE_INFINITY, objective: Number.POSITIVE_INFINITY };
  let violation = 0;
  for (const c of constraints) {
    const m = ctx.runner.mean(arm, metricKey(c.metric));
    violation += m === null ? Number.POSITIVE_INFINITY : excess(c, m);
  }
  return { arm, violation, objective: objective.direction === "minimize" ? value : -value };
}

/** How far the mean is on the wrong side of the threshold, relative to the threshold's size. */
function excess(c: Constraint, mean: number): number {
  const gap = c.op === "<=" || c.op === "<" ? mean - c.threshold : c.threshold - mean;
  const strict = (c.op === "<" || c.op === ">") && gap === 0;
  return gap > 0 || strict
    ? Math.max(gap, 0) / Math.max(1e-12, Math.abs(c.threshold) || 1) + (strict ? 1e-12 : 0)
    : 0;
}

/** Above any objective value: infeasible scores sort after every feasible one. */
const INFEASIBLE = 1e15;
const scalar = (s: Score) =>
  s.violation > 0 ? INFEASIBLE + Math.min(s.violation, INFEASIBLE) : s.objective;

const better = (a: Score, b: Score) =>
  a.violation !== b.violation ? a.violation - b.violation : a.objective - b.objective;

/**
 * CMA-ES with margin over the factors (continuous and integer/categorical together), each point
 * run with the study's replications, then Kim and Nelson's KN procedure among the best distinct
 * points with common random numbers.
 */
export async function optimize(ctx: StudyContext<"optimize">): Promise<MethodOutcome> {
  const { factors, method, designSeed, replications } = ctx.definition;
  const cma = createCmaEs({
    kinds: coordinateKinds(factors),
    rng: rngFor(designSeed, "cmaes"),
    ...(method.populationSize === undefined ? {} : { populationSize: method.populationSize }),
  });
  const lambda = cma.populationSize;
  const evaluated: number[] = [];
  const history: StudyAnalysisOf<"optimize">["history"] = [];
  const uh = createUncertaintyHandler({
    rng: rngFor(designSeed, "uncertainty"),
    initial: replications,
    max: searchCeiling(method, replications),
  });
  let asked = 0;
  let deepest = replications;
  while (asked + lambda <= method.maxPoints && !ctx.runner.cancelled) {
    const points = cma.ask();
    asked += lambda;
    const depth = uh.replications;
    deepest = Math.max(deepest, depth);
    const arms = await runPoints(ctx, points, depth);
    if (ctx.runner.cancelled) break;
    // Re-evaluate a few points on the next `depth` seeds and adapt the depth to how far their
    // ranks moved (Hansen et al. 2009). Ranking then uses every replication each point has.
    const picked = uh.pickReevaluated(arms.length);
    const first = arms.map((a) => scalar(score(ctx, a)));
    const again = picked.map((i) => arms[i] as number);
    await ctx.runner.run(again, depth, 2 * depth);
    if (ctx.runner.cancelled) break;
    const objectiveKey = metricKey(method.objective.metric);
    const fresh = again.map((a) => {
      const xs = ctx.runner.column(a, objectiveKey, 2 * depth).slice(depth);
      const done = xs.filter((v): v is number => v !== null);
      const m =
        done.length === 0
          ? Number.POSITIVE_INFINITY
          : done.reduce((x, y) => x + y, 0) / done.length;
      return method.objective.direction === "minimize" ? m : -m;
    });
    uh.update(
      first,
      picked,
      fresh.map((f, k) => {
        const s = score(ctx, again[k] as number);
        return s.violation > 0 ? INFEASIBLE + s.violation : f;
      }),
    );
    const scores = arms.map((a) => score(ctx, a));
    const order = scores
      .map((_, i) => i)
      .sort((i, j) => better(scores[i] as Score, scores[j] as Score));
    const rank = new Array<number>(arms.length);
    order.forEach((i, r) => {
      rank[i] = r;
    });
    cma.tell(points, rank);
    evaluated.push(...arms);
    const best = [...new Set(evaluated)].map((a) => score(ctx, a)).sort(better)[0];
    const mean =
      best === undefined ? null : ctx.runner.mean(best.arm, metricKey(method.objective.metric));
    if (best !== undefined && mean !== null)
      history.push({
        generation: cma.generation,
        arm: ctx.runner.arms[best.arm]?.id ?? "baseline",
        mean,
      });
  }

  const ranked = [...new Set(evaluated)].map((a) => score(ctx, a)).sort(better);
  const feasible = ranked.filter((s) => s.violation === 0 && Number.isFinite(s.objective));
  const idOf = (a: number) => ctx.runner.arms[a]?.id ?? "baseline";
  const key = metricKey(method.objective.metric);
  // Points that gave identical values on every seed behave identically under common random
  // numbers (e.g. a third station nothing can use); KN could never separate them, so only the
  // best-ranked of each such group goes forward and the others are listed as its duplicates.
  const finalists: number[] = [];
  const duplicates: Record<string, ScenarioRef[]> = {};
  const columnOf = (a: number) => JSON.stringify(ctx.runner.column(a, key, replications));
  for (const s of feasible) {
    if (finalists.length === method.selection.finalists) break;
    const twin = finalists.find((f) => columnOf(f) === columnOf(s.arm));
    if (twin === undefined) finalists.push(s.arm);
    else duplicates[idOf(twin)] = [...(duplicates[idOf(twin)] ?? []), idOf(s.arm)];
  }
  const sel = method.selection;

  let selection: StudyAnalysisOf<"optimize">["selection"];
  if (finalists.length === 0) {
    selection = {
      method: "kn",
      alpha: sel.alpha,
      indifferenceZone: sel.indifferenceZone,
      finalists: [],
      outcome: "no-feasible",
      selected: null,
      selectedValues: null,
      duplicates: {},
      survivors: [],
      replications: {},
    };
  } else if (finalists.length === 1 || ctx.runner.cancelled) {
    const only = finalists.length === 1 && !ctx.runner.cancelled;
    selection = {
      method: "kn",
      alpha: sel.alpha,
      indifferenceZone: sel.indifferenceZone,
      finalists: finalists.map(idOf),
      outcome: only ? "selected" : "budget-exhausted",
      selected: only ? idOf(finalists[0] as number) : null,
      selectedValues: only ? { ...(ctx.runner.values[finalists[0] as number] ?? {}) } : null,
      duplicates,
      survivors: finalists.map(idOf),
      replications: Object.fromEntries(
        finalists.map((a) => [idOf(a), ctx.runner.present(a, key).length]),
      ),
    };
  } else {
    const n0 = Math.max(KN_FIRST_STAGE, replications);
    const kn = await knSelect({
      systems: finalists.length,
      n0,
      alpha: sel.alpha,
      delta: sel.indifferenceZone,
      direction: method.objective.direction,
      maxReplications: Math.max(n0, sel.maxReplications),
      sample: async (systems, r) => {
        const arms = systems.map((s) => finalists[s] as number);
        await ctx.runner.run(arms, r, r + 1);
        return arms.map((a) => ctx.runner.column(a, key, r + 1)[r] ?? null);
      },
    });
    selection = {
      method: "kn",
      alpha: sel.alpha,
      indifferenceZone: sel.indifferenceZone,
      finalists: finalists.map(idOf),
      outcome: ctx.runner.cancelled ? "budget-exhausted" : kn.outcome,
      selected:
        kn.selected === null || ctx.runner.cancelled
          ? null
          : idOf(finalists[kn.selected] as number),
      selectedValues:
        kn.selected === null || ctx.runner.cancelled
          ? null
          : { ...(ctx.runner.values[finalists[kn.selected] as number] ?? {}) },
      duplicates,
      survivors: kn.survivors.map((s) => idOf(finalists[s] as number)),
      replications: Object.fromEntries(finalists.map((a, i) => [idOf(a), kn.replications[i] ?? 0])),
    };
  }

  return {
    analysis: {
      kind: "optimize",
      points: studyPointsOf(ctx, evaluated),
      search: {
        method: "cma-es-margin",
        generations: cma.generation,
        populationSize: lambda,
        evaluated: new Set(evaluated).size,
        deepest,
        ceiling: searchCeiling(method, replications),
      },
      history,
      selection,
    },
    statement: statement(ctx, selection, cma.generation, lambda, new Set(evaluated).size, deepest),
    references: [
      REFERENCES.cmaes,
      REFERENCES.margin,
      REFERENCES.uncertainty,
      REFERENCES.kn,
      REFERENCES.crn,
    ],
  };
}

function statement(
  ctx: StudyContext<"optimize">,
  s: StudyAnalysisOf<"optimize">["selection"],
  generations: number,
  lambda: number,
  points: number,
  deepest: number,
): string {
  const { method, replications } = ctx.definition;
  const key = metricKey(method.objective.metric);
  const reps =
    deepest > replications
      ? `${replications} to ${deepest} replications per point (raised when re-evaluated points changed rank by more than chance, so noise was deciding the ranking)`
      : `${replications} replications per point`;
  const search = `CMA-ES with margin searched ${points} distinct points (${generations} generations of ${lambda}) with ${reps} to ${method.objective.direction} ${key}.`;
  if (s.outcome === "no-feasible")
    return `${search} No evaluated point met every constraint by its mean, so nothing was selected. Relax a constraint, widen the factor ranges or raise maxPoints.`;
  const armIndex = (id: string) => ctx.runner.arms.findIndex((a) => a.id === id);
  const describe = (id: string) => {
    const a = armIndex(id);
    const e = estimate(ctx.runner.present(a, key));
    const values = Object.entries(ctx.runner.values[a] ?? {})
      .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
      .join(", ");
    const ci =
      e.kind === "interval"
        ? `${fmt(e.mean)} (95% CI ${fmt(e.ci.lower)} to ${fmt(e.ci.upper)}, ${e.n} replications)`
        : "no interval";
    const checks = method.constraints.map(
      (c) => checkConstraint(c, estimate(ctx.runner.present(a, metricKey(c.metric)))).verdict,
    );
    const feas =
      checks.length === 0
        ? ""
        : checks.every((v) => v === "satisfied")
          ? " It meets every constraint at 95% confidence."
          : ` Constraint checks at 95%: ${checks.join(", ")}.`;
    return `${id} (${values}): ${ci}.${feas}`;
  };
  const guarantee = `probability of correct selection at least ${fmt(1 - s.alpha)} when the best finalist beats the others by at least ${fmt(s.indifferenceZone)}`;
  const twins = Object.entries(s.duplicates)
    .map(([kept, same]) => `${same.join(", ")} gave the same values as ${kept} on every seed`)
    .join("; ");
  const dup = twins === "" ? "" : ` Left out of selection as identical in behaviour: ${twins}.`;
  if (s.outcome === "selected" && s.selected !== null) {
    if (s.finalists.length === 1)
      return `${search} Only one point met the constraints by its mean, so no selection procedure ran: ${describe(s.selected)} It is the best evaluated point, not a proven optimum.`;
    return `${search} Kim and Nelson's KN procedure among the ${s.finalists.length} best points selected ${describe(s.selected)} Guarantee: ${guarantee}. It is the best of the evaluated points, not a proven global optimum.${dup}`;
  }
  return `${search} KN ran out of replications (${method.selection.maxReplications} per finalist) with ${s.survivors.length} points still in contention (${s.survivors.join(", ")}): their objective means are within the indifference zone of each other given the noise, so any of them is a reasonable choice, or raise maxReplications to separate them. Leader: ${describe(s.survivors[0] ?? s.finalists[0] ?? "")}`;
}
