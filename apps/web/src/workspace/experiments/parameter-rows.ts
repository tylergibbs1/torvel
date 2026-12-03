import type { ObjectId, Scenario } from "../../data/types.ts";

/** One row of the Experiments parameter table: a parameter any compared scenario changes. */
export interface ParameterRow {
  readonly key: string;
  readonly object: ObjectId;
  readonly parameter: string;
  /** Value the model has now, shown where a scenario leaves the parameter alone. */
  readonly baseline: string;
  /** Per scenario (same order as the input), the override value, or null when it keeps the baseline. */
  readonly values: readonly (string | null)[];
}

/**
 * Reads a parameter's value from the model as it is now (`WorkspaceSource.parameterValue` bound to
 * the current document). Scenario overrides carry no baseline copy, so there is nothing stale to show.
 */
export type ReadParameter = (object: ObjectId, parameter: string) => string | null;

export function parameterRows(
  scenarios: readonly Scenario[],
  read: ReadParameter,
): readonly ParameterRow[] {
  const rows = new Map<string, { object: ObjectId; parameter: string }>();
  for (const s of scenarios)
    for (const o of s.overrides) {
      const key = `${o.object}|${o.parameter}`;
      if (!rows.has(key)) rows.set(key, { object: o.object, parameter: o.parameter });
    }
  return [...rows].map(([key, r]) => ({
    key,
    ...r,
    baseline: read(r.object, r.parameter) ?? "—",
    values: scenarios.map(
      (s) =>
        s.overrides.find((o) => o.object === r.object && o.parameter === r.parameter)?.value ??
        null,
    ),
  }));
}
