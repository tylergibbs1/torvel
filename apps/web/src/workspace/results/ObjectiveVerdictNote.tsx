import { Equal, Sparkles } from "lucide-react";
import { fmt, fmtSigned } from "../../lib/format.ts";
import type { ObjectiveReading } from "../../lib/stats.ts";
import { t } from "../../locales/t.ts";

const list = new Intl.ListFormat("en", { type: "conjunction" });

/** Headline and hint for a verdict. Only `best` names a winner; the verdict type guarantees it is significant. */
function copy(
  { kpi, verdict }: ObjectiveReading,
  name: (id: string) => string,
  evaluated: number,
): { headline: string; hint: string | null } {
  const label = kpi.label;
  switch (verdict.kind) {
    case "best": {
      const d = verdict.best.difference;
      return {
        headline: t("results.verdict.best", {
          kpi: label,
          name: name(verdict.best.arm),
          delta: fmtSigned(d.mean, kpi.decimals),
          unit: kpi.unit,
          half: fmt(d.ci.halfWidth, kpi.decimals),
        }),
        hint: t("results.notOptimum", { n: evaluated }),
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

/** The experiment's answer on its objective: a best observed candidate, a tie, or no difference. */
export function ObjectiveVerdictNote({
  reading,
  name,
  evaluated,
}: {
  reading: ObjectiveReading;
  name: (id: string) => string;
  /** Scenarios in the experiment, baseline included. */
  evaluated: number;
}) {
  const { headline, hint } = copy(reading, name, evaluated);
  const Icon = reading.verdict.kind === "best" ? Sparkles : Equal;
  return (
    <div
      className="flex items-start gap-3 surface-card p-4"
      role="note"
      data-handle={`results:verdict:${reading.verdict.kind}`}
    >
      <Icon
        className={
          reading.verdict.kind === "best"
            ? "mt-0.5 size-4 shrink-0 text-accent"
            : "mt-0.5 size-4 shrink-0 text-muted-foreground"
        }
        aria-hidden
      />
      <div className="flex flex-col gap-0.5 text-13">
        <span>{headline}</span>
        {hint && <span className="text-12 text-muted-foreground">{hint}</span>}
      </div>
    </div>
  );
}
