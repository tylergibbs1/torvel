import type {
  Constraint,
  ConstraintCheck,
  Estimate,
  Feasibility,
  MetricSummary,
} from "@unbuilt/contracts";
import { metricKey } from "@unbuilt/contracts";

const meets = (op: Constraint["op"], value: number, threshold: number): boolean => {
  switch (op) {
    case "<=":
      return value <= threshold;
    case "<":
      return value < threshold;
    case ">=":
      return value >= threshold;
    case ">":
      return value > threshold;
  }
};

/**
 * Satisfied when the whole 95% interval of the mean meets the constraint,
 * violated when none of it does, inconclusive otherwise. A single replication
 * is judged on its value (basis `point`).
 */
export function checkConstraint(constraint: Constraint, est: Estimate): ConstraintCheck {
  const { op, threshold } = constraint;
  switch (est.kind) {
    case "empty":
      return { constraint, verdict: "noData", basis: "none" };
    case "insufficient":
      return {
        constraint,
        verdict: meets(op, est.mean, threshold) ? "satisfied" : "violated",
        basis: "point",
      };
    case "interval": {
      const lo = meets(op, est.ci.lower, threshold);
      const hi = meets(op, est.ci.upper, threshold);
      const verdict = lo && hi ? "satisfied" : !lo && !hi ? "violated" : "inconclusive";
      return { constraint, verdict, basis: "ci" };
    }
  }
}

export function feasibility(
  constraints: readonly Constraint[],
  summaries: readonly MetricSummary[],
): Feasibility {
  const checks = constraints.map((c) => {
    const key = metricKey(c.metric);
    const summary = summaries.find((s) => s.metric === key);
    return checkConstraint(c, summary?.estimate ?? { kind: "empty", n: 0 });
  });
  const has = (v: ConstraintCheck["verdict"]) => checks.some((c) => c.verdict === v);
  const status = has("violated")
    ? "infeasible"
    : has("noData")
      ? "unknown"
      : has("inconclusive")
        ? "inconclusive"
        : "feasible";
  return { status, checks };
}
