import { Diff, Equal, Trophy } from "lucide-react";
import { deltaUnit, intervalDecimals, quantity, signedQuantity } from "../../lib/quantity.ts";
import type { ObjectiveReading } from "../../lib/stats.ts";
import { t } from "../../locales/t.ts";
import type { LargestDifference } from "./heat.ts";
import { familyText, levelText } from "./judgement.ts";

const list = new Intl.ListFormat("en", { type: "conjunction" });

/** Headline and hint for a verdict. Only `best` names a winner; the verdict type guarantees it is significant within its family. */
function copy(
  { kpi, verdict }: ObjectiveReading,
  name: (id: string) => string,
  evaluated: number,
): { headline: string; hint: string | null } {
  const label = kpi.label;
  switch (verdict.kind) {
    case "best": {
      const d = verdict.best.test;
      const places = intervalDecimals(d.interval.halfWidth, kpi.decimals);
      return {
        headline: t("results.verdict.best", {
          kpi: label,
          name: name(verdict.best.arm),
          delta: signedQuantity(d.mean, deltaUnit(kpi.unit), places),
          level: levelText(d.interval.level),
          half: quantity(d.interval.halfWidth, deltaUnit(kpi.unit), places),
        }),
        hint: t("results.notOptimum", { count: evaluated }),
      };
    }
    case "tie":
      return {
        headline: t("results.verdict.tie", {
          kpi: label,
          names: list.format(verdict.tied.map((x) => name(x.arm))),
        }),
        hint: t("results.verdict.tieHint"),
      };
    case "no-difference":
      return noDifference(verdict.reason, label);
    case "no-candidate":
      return { headline: t("results.verdict.noCandidate", { kpi: label }), hint: null };
  }
}

function noDifference(
  reason: Extract<ObjectiveReading["verdict"], { kind: "no-difference" }>["reason"],
  kpi: string,
): { headline: string; hint: string | null } {
  switch (reason) {
    case "unchanged":
      return {
        headline: t("results.verdict.unchanged", { kpi }),
        hint: t("results.verdict.unchangedHint"),
      };
    case "within-noise":
      return {
        headline: t("results.verdict.withinNoise", { kpi }),
        hint: t("results.verdict.withinNoiseHint"),
      };
    case "worse":
      return { headline: t("results.verdict.worse", { kpi }), hint: null };
    case "too-few-replications":
      return {
        headline: t("results.verdict.tooFew", { kpi }),
        hint: t("results.verdict.tooFewHint"),
      };
  }
}

/** Copy for the largest significant paired difference, the headline when nothing is an objective. */
function largestCopy(
  d: LargestDifference | null,
  name: (id: string) => string,
): { headline: string; hint: string | null } {
  if (d === null)
    return { headline: t("results.headline.none"), hint: t("experiments.objectiveHint") };
  const places = intervalDecimals(d.difference.half, d.kpi.decimals);
  return {
    headline: t("results.headline.largest", {
      name: name(d.scenario),
      kpi: d.kpi.label,
      delta: signedQuantity(d.difference.mean, deltaUnit(d.kpi.unit), places),
      level: levelText(d.difference.judged.level),
      half: quantity(d.difference.half ?? 0, deltaUnit(d.kpi.unit), places),
    }),
    hint: t("results.headline.noObjective"),
  };
}

/**
 * The page's answer, as its heading: the verdict on the objective (a best observed candidate, a
 * tie, or no difference), or, with no objective, the largest significant paired difference. The
 * Holm family the verdict was judged in is always named under it.
 */
export function ObjectiveVerdictNote({
  reading,
  largest = null,
  name,
  evaluated,
}: {
  reading: ObjectiveReading | null;
  /** Used only when `reading` is null. */
  largest?: LargestDifference | null;
  name: (id: string) => string;
  /** Scenarios in the experiment, baseline included. */
  evaluated: number;
}) {
  const { headline, hint } = reading ? copy(reading, name, evaluated) : largestCopy(largest, name);
  const kind = reading ? reading.verdict.kind : largest ? "largest" : "none";
  const family = reading
    ? reading.verdict.kind === "no-candidate"
      ? null
      : reading.verdict.family
    : (largest?.difference.judged.family ?? null);
  const Icon = kind === "best" ? Trophy : kind === "largest" ? Diff : Equal;
  return (
    <div className="flex items-start gap-3" role="note" data-handle={`results:verdict:${kind}`}>
      <Icon className="mt-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="flex flex-col gap-1">
        <h2 className="text-20 font-semibold text-balance">{headline}</h2>
        {family && (
          <p className="text-12 text-faint" data-handle="results:family">
            {familyText(family)}
          </p>
        )}
        {hint && <p className="text-13 text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}
