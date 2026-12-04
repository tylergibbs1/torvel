import type { Estimate, ExperimentResult } from "@torvel/contracts";
import { QUANTILE_POINTS } from "./stats/estimate.ts";

type Cell = string | number | null;

/** RFC 4180 field: quoted when it holds a comma, quote or line break. Numbers use `String(n)`. */
function field(cell: Cell): string {
  if (cell === null) return "";
  const s = String(cell);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function csv(rows: readonly (readonly Cell[])[]): string {
  return `${rows.map((r) => r.map(field).join(",")).join("\r\n")}\r\n`;
}

/** One row per arm and replication; one column per tracked metric. Empty cells mean no value. */
export function replicationsCsv(result: ExperimentResult): string {
  const keys = result.metrics.map((m) => m.key);
  const rows: Cell[][] = [
    ["arm", "label", "replication", "seed", "status", "event_count", ...keys],
  ];
  for (const arm of result.arms) {
    for (const r of arm.replications) {
      const done = r.status === "completed";
      rows.push([
        arm.id,
        arm.label,
        r.replication,
        r.seed,
        r.status,
        done ? r.eventCount : null,
        ...keys.map((k) => (done ? (r.values[k] ?? null) : null)),
      ]);
    }
  }
  return csv(rows);
}

const parts = (e: Estimate | undefined): Cell[] => {
  if (e === undefined || e.kind === "empty") return [e?.n ?? null, null, null, null, null];
  if (e.kind === "insufficient") return [e.n, e.mean, null, null, null];
  return [e.n, e.mean, e.stdDev, e.ci.lower, e.ci.upper];
};

/**
 * One row per arm and metric: mean, sample standard deviation, 95% interval,
 * quantiles of the replication values, the paired difference to the baseline (unadjusted 95%),
 * and that difference judged within the metric's Holm family (`holm_*`).
 */
export function summaryCsv(result: ExperimentResult): string {
  const qs = QUANTILE_POINTS;
  const rows: Cell[][] = [
    [
      "arm",
      "label",
      "status",
      "feasibility",
      "metric",
      "n",
      "mean",
      "std_dev",
      "ci95_lower",
      "ci95_upper",
      "missing",
      ...qs.map((p) => `q${p}`),
      "diff_pairs",
      "diff_mean",
      "diff_std_dev",
      "diff_ci95_lower",
      "diff_ci95_upper",
      "holm_family_size",
      "holm_p",
      "holm_adjusted_p",
      "holm_level",
      "holm_lower",
      "holm_upper",
      "holm_significant",
    ],
  ];
  for (const arm of result.arms) {
    for (const s of arm.summaries) {
      const diff = parts(s.difference?.estimate);
      rows.push([
        arm.id,
        arm.label,
        arm.status,
        arm.feasibility.status,
        s.metric,
        ...parts(s.estimate),
        s.missing,
        ...qs.map((p) => s.quantiles?.points.find((q) => q.p === p)?.value ?? null),
        s.difference?.pairs ?? null,
        ...diff.slice(1),
        ...(s.test === null
          ? [null, null, null, null, null, null, null]
          : [
              s.test.family.size,
              s.test.p,
              s.test.adjustedP,
              s.test.interval.level,
              s.test.interval.lower,
              s.test.interval.upper,
              s.test.significant ? "yes" : "no",
            ]),
      ]);
    }
  }
  return csv(rows);
}
