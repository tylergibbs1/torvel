import { type Model, MS_PER_TIME_UNIT, TorvelError, type ValidationIssue } from "@torvel/contracts";
import type {
  EngineDataset,
  EngineExpr,
  EngineObservers,
  EngineStatistic,
  ProbeTarget,
} from "@torvel/engine";
import { type CheckOutcome, checkExpression, type ExprScope, modelScope } from "./expr/check.ts";
import type { ExprType } from "./expr/issues.ts";
import { type Lowering, lowerExpression } from "./expr/lower.ts";
import { error } from "./issues.ts";

// Datasets and user statistics (contracts/src/analysis.ts): their expressions read the running
// model through state functions and never draw, so observing cannot change a run.

/** The types an observer's value may have: a number, a duration (kept in seconds) or a condition. */
const VALUE: readonly ExprType[] = ["number", "duration", "bool"];

/** What an observer field may read: state functions, no draws; attributes only in a tally. */
function observerScope(model: Model, entity: boolean): ExprScope {
  const state = new Map<string, "node" | "pool">(
    model.objects.map((o) => [o.id, o.kind === "resourcePool" ? "pool" : "node"]),
  );
  return { ...modelScope(model, entity), state, noDraws: true };
}

interface ObserverField {
  readonly path: readonly (string | number)[];
  readonly what: string;
  readonly text: string;
  readonly entity: boolean;
  readonly expected: readonly ExprType[];
}

function observerFields(model: Model): ObserverField[] {
  const datasets = (model.datasets ?? []).map(
    (d, i): ObserverField => ({
      path: ["model", "datasets", i, "expr"],
      what: `Dataset "${d.id}"`,
      text: d.expr,
      entity: false,
      expected: VALUE,
    }),
  );
  const statistics = (model.statistics ?? []).flatMap((s, i): ObserverField[] => {
    const entity = s.kind === "tally";
    const value: ObserverField = {
      path: ["model", "statistics", i, "value"],
      what: `Statistic "${s.id}"`,
      text: s.value,
      entity,
      expected: VALUE,
    };
    if (s.kind !== "tally" || s.when === undefined) return [value];
    return [
      value,
      {
        path: ["model", "statistics", i, "when"],
        what: `Statistic "${s.id}" when`,
        text: s.when,
        entity,
        expected: ["bool"],
      },
    ];
  });
  return [...datasets, ...statistics];
}

/** Entities enter every flow object from upstream except where they are created. */
const ENTERABLE = (kind: Model["objects"][number]["kind"]) =>
  kind !== "resourcePool" && kind !== "source" && kind !== "tableSource";

/** Ids are unique, tallies listen at a flow object, and every expression types. */
export function observerIssues(model: Model): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const unique = (what: string, ids: readonly string[], path: string) => {
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      if (seen.has(id))
        issues.push(
          error("duplicate_id", `Duplicate ${what} id "${id}"`, { path: ["model", path, i] }),
        );
      seen.add(id);
    });
  };
  unique(
    "dataset",
    (model.datasets ?? []).map((d) => d.id),
    "datasets",
  );
  unique(
    "statistic",
    (model.statistics ?? []).map((s) => s.id),
    "statistics",
  );
  (model.statistics ?? []).forEach((s, i) => {
    if (s.kind !== "tally") return;
    const at = model.objects.find((o) => o.id === s.at);
    if (at === undefined || !ENTERABLE(at.kind))
      issues.push(
        error(
          "unknown_reference",
          `Statistic "${s.id}" counts entities entering "${s.at}", which is not an object entities enter from upstream`,
          { objectId: s.at, path: ["model", "statistics", i, "at"] },
        ),
      );
  });
  const scopes = { entity: observerScope(model, true), none: observerScope(model, false) };
  for (const f of observerFields(model)) {
    const r = checkExpression(f.text, f.entity ? scopes.entity : scopes.none, f.expected);
    if (r.ok) continue;
    issues.push(
      error(
        "invalid_expression",
        `${f.what}: ${r.message} (at character ${r.offset + 1} of "${f.text}")`,
        { path: [...f.path] },
      ),
    );
  }
  return issues;
}

/** Compiles a validated model's observers; undefined when it defines none. */
export function compileObservers(
  model: Model,
  base: Lowering,
  node: (id: string) => number,
  pool: (id: string) => number | undefined,
): EngineObservers | undefined {
  const datasets = model.datasets ?? [];
  const statistics = model.statistics ?? [];
  if (datasets.length === 0 && statistics.length === 0) return undefined;
  const probeTarget = (id: string): ProbeTarget => {
    const p = pool(id);
    return p === undefined ? { kind: "node", index: node(id) } : { kind: "pool", index: p };
  };
  const lower = (text: string, entity: boolean, where: string) => {
    const scope = observerScope(model, entity);
    const checked: CheckOutcome = checkExpression(text, scope, VALUE);
    if (!checked.ok) throw new TorvelError("internal", `compile: ${where}: ${checked.message}`);
    const expr: EngineExpr = lowerExpression(checked.expr, { ...base, scope, probeTarget });
    return { expr, unit: checked.type === "duration" ? ("s" as const) : ("number" as const) };
  };
  return {
    datasets: datasets.map((d): EngineDataset => {
      const { expr, unit } = lower(d.expr, false, `dataset ${d.id}`);
      return {
        id: d.id,
        expr,
        unit,
        everyTicks:
          d.sample.kind === "change"
            ? null
            : Math.max(1, Math.round(d.sample.every.value * MS_PER_TIME_UNIT[d.sample.every.unit])),
        maxPoints: d.maxPoints,
      };
    }),
    statistics: statistics.map((s): EngineStatistic => {
      if (s.kind === "level") {
        const { expr, unit } = lower(s.value, false, `statistic ${s.id}`);
        return { kind: "level", id: s.id, value: expr, unit };
      }
      const { expr, unit } = lower(s.value, true, `statistic ${s.id}`);
      return {
        kind: "tally",
        id: s.id,
        at: node(s.at),
        value: expr,
        when: s.when === undefined ? null : lower(s.when, true, `statistic ${s.id} when`).expr,
        unit,
      };
    }),
  };
}
