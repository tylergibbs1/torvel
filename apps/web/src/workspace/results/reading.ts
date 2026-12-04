import type { ExperimentResults, KpiDefinition, ScenarioResult } from "../../data/types.ts";
import { deltaUnit, intervalDecimals, quantity, signedInterval } from "../../lib/quantity.ts";
import { type Comparison, estimate, objectiveReading } from "../../lib/stats.ts";
import { t } from "../../locales/t.ts";
import { comparisons, largestDifference } from "./heat.ts";
import { levelText } from "./judgement.ts";

/**
 * How one change reads. `better` and `worse` follow the KPI's goal; `higher` and `lower` are for a
 * KPI with no better side. Every one of them needs the Holm-judged interval to exclude zero.
 */
export type Call = "better" | "worse" | "higher" | "lower" | "noClearDifference" | "untested";

export function callOf(c: Comparison): Call {
  const judged = c.difference.judged;
  if (judged === null) return "untested";
  if (!judged.significant) return "noClearDifference";
  if (c.kind === "verdict" && c.verdict !== "unclear") return c.verdict;
  return c.difference.mean > 0 ? "higher" : "lower";
}

export const callText = (call: Call): string => t(`results.call.${call}`);

/** "Mean WIP" → "mean WIP": a KPI label in the middle of a sentence, acronyms kept. */
function kpiNoun(kpi: Pick<KpiDefinition, "label">): string {
  const [first = "", second = ""] = kpi.label;
  return second === second.toLowerCase() ? first.toLowerCase() + kpi.label.slice(1) : kpi.label;
}

/** The page's answer: a heading in plain words, the evidence once under it, and an optional hint. */
export interface Answer {
  readonly kind:
    | "best"
    | "tie"
    | "no-difference"
    | "no-candidate"
    | "largest"
    | "none"
    | "single"
    | "empty";
  readonly title: string;
  /** The evidence behind the title, said once: the interval, the baseline and the replications. */
  readonly support: string | null;
  readonly hint: string | null;
  /** The scenario the title is about, so the page can lead with it. */
  readonly scenario: string | null;
}

const absQuantity = (v: number, kpi: KpiDefinition, half: number | null) =>
  quantity(Math.abs(v), deltaUnit(kpi.unit), intervalDecimals(half, kpi.decimals));

function support(
  results: ExperimentResults,
  kpi: KpiDefinition,
  d: { mean: number; half: number | null; level: number },
): string {
  return t("results.answer.support", {
    interval: signedInterval(d.mean, d.half, deltaUnit(kpi.unit), kpi.decimals),
    baseline: results.scenarios[0]?.name ?? "",
    level: levelText(d.level),
    count: results.replications,
  });
}

const nameOf = (results: ExperimentResults, arm: string) =>
  results.scenarios.find((s) => s.scenario === arm)?.name ?? arm;

/**
 * What the results say, as the page's heading: the objective's verdict (a best scenario, a tie or
 * no clear difference), the largest clear change when no KPI is an objective, or a plain mean when
 * only one scenario ran. Only a change Holm's procedure supports is ever stated as one.
 */
export function answerOf(results: ExperimentResults): Answer {
  const answer = readAnswer(results);
  // An arm that breaks a constraint is drawn with the rest but never named; say why once.
  const infeasible = results.scenarios.some((s) => s.feasibility === "infeasible");
  return infeasible && answer.kind !== "single"
    ? { ...answer, hint: t("results.answer.infeasibleHint") }
    : answer;
}

function readAnswer(results: ExperimentResults): Answer {
  const [base, ...candidates] = results.scenarios;
  const lead = results.kpis.find((k) => k.objective !== null) ?? results.kpis[0];
  if (!base || !lead)
    return { kind: "empty", title: "", support: null, hint: null, scenario: null };
  if (candidates.length === 0) {
    const e = estimate(base.values[lead.key]);
    return {
      kind: "single",
      title: t("results.answer.single", {
        kpi: lead.label,
        value: quantity(e.mean, lead.unit, intervalDecimals(e.half, lead.decimals)),
        name: base.name,
      }),
      support: t("results.answer.singleSupport", { count: results.replications }),
      hint: null,
      scenario: base.scenario,
    };
  }
  const reading = objectiveReading(results);
  if (reading === null) return largestAnswer(results);
  const { kpi, verdict } = reading;
  const noun = kpiNoun(kpi);
  switch (verdict.kind) {
    case "best": {
      const d = verdict.best.test;
      const half = d.interval.halfWidth;
      return {
        kind: "best",
        title: t(d.mean > 0 ? "results.answer.raises" : "results.answer.cuts", {
          name: nameOf(results, verdict.best.arm),
          kpi: noun,
          delta: absQuantity(d.mean, kpi, half),
        }),
        support: support(results, kpi, { mean: d.mean, half, level: d.interval.level }),
        hint:
          candidates.length > 1
            ? t("results.notOptimum", { count: results.scenarios.length })
            : null,
        scenario: verdict.best.arm,
      };
    }
    case "tie":
      return {
        kind: "tie",
        title: t("results.answer.tie", {
          names: list.format(verdict.tied.map((x) => nameOf(results, x.arm))),
          kpi: noun,
        }),
        support: t("results.verdict.tieHint"),
        hint: null,
        scenario: verdict.tied[0].arm,
      };
    case "no-candidate":
      return {
        kind: "no-candidate",
        title: t("results.answer.noCandidate", { kpi: noun }),
        support: t("results.answer.noCandidateSupport"),
        hint: null,
        scenario: null,
      };
    case "no-difference": {
      const [title, hint] = NO_DIFFERENCE[verdict.reason];
      return {
        kind: "no-difference",
        title: t(title, { kpi: noun }),
        support: t(hint, { baseline: base.name }),
        hint: null,
        scenario: null,
      };
    }
  }
}

const list = new Intl.ListFormat("en", { type: "conjunction" });

const NO_DIFFERENCE = {
  "within-noise": ["results.answer.noDifference", "results.answer.noDifferenceSupport"],
  unchanged: ["results.answer.unchanged", "results.answer.unchangedSupport"],
  worse: ["results.answer.worse", "results.answer.worseSupport"],
  "too-few-replications": ["results.answer.tooFew", "results.answer.tooFewSupport"],
} as const;

/** With no objective: the largest change Holm supports, said as raised or lowered, never better. */
function largestAnswer(results: ExperimentResults): Answer {
  const d = largestDifference(results);
  const base = results.scenarios[0]?.name ?? "";
  if (d === null)
    return {
      kind: "none",
      title: t("results.answer.noneClear", { baseline: base }),
      support: t("results.answer.noObjective"),
      hint: null,
      scenario: null,
    };
  const { kpi, difference } = d;
  return {
    kind: "largest",
    title: t(difference.mean > 0 ? "results.answer.raises" : "results.answer.lowers", {
      name: nameOf(results, d.scenario),
      kpi: kpiNoun(kpi),
      delta: absQuantity(difference.mean, kpi, difference.half),
    }),
    support: support(results, kpi, {
      mean: difference.mean,
      half: difference.half,
      level: difference.judged.level,
    }),
    hint: t("results.answer.noObjective"),
    scenario: d.scenario,
  };
}

/**
 * How the results were judged, said once for the page in a plant engineer's words: paired seeds,
 * Holm’s adjustment and the size of each KPI’s family; a shorter note when only one scenario ran.
 */
export function methodNote(results: ExperimentResults): string {
  const comparisonsPerKpi = Math.max(0, results.scenarios.length - 1);
  return t(comparisonsPerKpi === 0 ? "results.methodSingle" : "results.method", {
    replications: t("experiments.replicationCount", { count: results.replications }),
    from: results.seeds[0] ?? 0,
    to: results.seeds[results.seeds.length - 1] ?? 0,
    comparisons: t("results.comparisonCount", { count: comparisonsPerKpi }),
  });
}

/** One scenario's row under a KPI: its mean, and its change from the baseline once judged. */
export interface KpiRow {
  readonly scenario: ScenarioResult;
  readonly mean: number;
  readonly half: number | null;
  /** Null for the baseline (and for every row when only one scenario ran). */
  readonly change: Comparison | null;
}

/** Each scenario's row for `kpi`, baseline first, every change judged in the KPI's Holm family. */
export function kpiRows(results: ExperimentResults, kpi: KpiDefinition): KpiRow[] {
  const judged = comparisons(results, kpi);
  return results.scenarios.map((s, i) => {
    const e = estimate(s.values[kpi.key]);
    return {
      scenario: s,
      mean: e.mean,
      half: e.half,
      change: i === 0 ? null : (judged[i - 1] ?? null),
    };
  });
}
