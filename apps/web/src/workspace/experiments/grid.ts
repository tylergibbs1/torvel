import type { ScenarioFeasibility } from "../../data/types.ts";
import type { Comparison, Estimate } from "../../lib/stats.ts";
import type { ParameterRow } from "./parameter-rows.ts";

/**
 * One point of the sweep. A tile never carries a bare number to colour: a candidate carries its
 * paired comparison against the baseline, so only a judged, significant difference can be tinted.
 */
export type GridTile =
  | { readonly kind: "baseline"; readonly scenario: string; readonly mean: Estimate }
  | {
      readonly kind: "candidate";
      readonly scenario: string;
      readonly mean: Estimate;
      readonly comparison: Comparison;
    }
  /** The engine found the scenario breaks a constraint. Hatched, whatever its mean. */
  | { readonly kind: "infeasible"; readonly scenario: string; readonly mean: Estimate }
  /** No scenario sits at this point, or it produced no value. */
  | { readonly kind: "notRun"; readonly scenario: string | null };

export interface GridAxis {
  object: string;
  parameter: string;
  /** Distinct parameter values, numerically ordered when they all parse as numbers. */
  values: readonly string[];
}

export interface Grid {
  x: GridAxis;
  y: GridAxis;
  /** Rows by y value (first = first y value), columns by x value. */
  tiles: readonly (readonly GridTile[])[];
}

/** A scenario's result on the heatmap's KPI. */
export type GridArm =
  | { readonly role: "baseline"; readonly scenario: string; readonly mean: Estimate }
  | {
      readonly role: "candidate";
      readonly scenario: string;
      readonly mean: Estimate;
      /** Paired difference against the baseline, judged against the objective when there is one. */
      readonly comparison: Comparison;
      readonly feasibility: ScenarioFeasibility;
    };

/** Effective values per scenario for a parameter row: the override, else the model's value. */
const effective = (row: ParameterRow) => row.values.map((v) => v ?? row.baseline);

function axis(row: ParameterRow): GridAxis {
  const distinct = [...new Set(effective(row))];
  const numeric = distinct.every((v) => Number.isFinite(Number.parseFloat(v)));
  return {
    object: row.object,
    parameter: row.parameter,
    values: numeric
      ? distinct.sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b))
      : distinct,
  };
}

function tileOf(scenario: string | null, arm: GridArm | undefined): GridTile {
  if (scenario === null || arm === undefined || !Number.isFinite(arm.mean.mean))
    return { kind: "notRun", scenario };
  if (arm.role === "baseline") return { kind: "baseline", scenario, mean: arm.mean };
  if (arm.feasibility === "infeasible") return { kind: "infeasible", scenario, mean: arm.mean };
  return { kind: "candidate", scenario, mean: arm.mean, comparison: arm.comparison };
}

/**
 * A grid over the two parameters the compared scenarios sweep. `rows` are the Experiments
 * parameter rows for `scenarioIds` (same order); `arms` the results per scenario. Null unless
 * exactly two parameters vary and each takes at least two values: anything else is not a grid.
 */
export function sweepGrid(
  rows: readonly ParameterRow[],
  scenarioIds: readonly string[],
  arms: readonly GridArm[],
): Grid | null {
  const swept = rows.filter((r) => new Set(effective(r)).size >= 2);
  if (swept.length !== 2) return null;
  const [xr, yr] = swept as [ParameterRow, ParameterRow];
  const x = axis(xr);
  const y = axis(yr);
  const xs = effective(xr);
  const ys = effective(yr);
  const at = new Map<string, string>();
  scenarioIds.forEach((id, i) => {
    at.set(`${xs[i]}|${ys[i]}`, id);
  });
  const byId = new Map(arms.map((a) => [a.scenario, a]));
  const tiles = y.values.map((yv) =>
    x.values.map((xv): GridTile => {
      const scenario = at.get(`${xv}|${yv}`) ?? null;
      return tileOf(scenario, scenario === null ? undefined : byId.get(scenario));
    }),
  );
  return { x, y, tiles };
}
