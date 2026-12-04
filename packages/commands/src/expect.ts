import {
  type Estimate,
  type ExperimentResult,
  type MetricRef,
  metricKey,
  type Project,
  type ReplicationResult,
  type ScenarioRef,
  TorvelError,
} from "@torvel/contracts";
import { estimate, readMetric } from "@torvel/experiments";
import type {
  Alert,
  ArmExpectation,
  ExpectationCheck,
  ExpectationReport,
  RunExpectation,
} from "./checks.ts";

type Names = ReadonlyMap<string, string>;

const namesOf = (project: Project): Names =>
  new Map<string, string>([
    ...project.model.objects.map((o): [string, string] => [o.id, o.name]),
    ...project.model.entityTypes.map((t): [string, string] => [t.id, t.name]),
    ...(project.model.statistics ?? []).map((s): [string, string] => [s.id, s.name]),
  ]);

function label(ref: MetricRef, names: Names): string {
  switch (ref.scope) {
    case "system":
      return `system ${ref.metric}`;
    case "object":
      return `${names.get(ref.objectId) ?? ref.objectId} ${ref.metric}`;
    case "entityType":
      return `${names.get(ref.entityTypeId) ?? ref.entityTypeId} ${ref.metric}`;
    case "statistic":
      return `${names.get(ref.statisticId) ?? ref.statisticId} ${ref.metric}`;
  }
}

/**
 * Refuses expectations on objects or entity types the model does not have, at
 * the start of the call rather than after a long run.
 */
export function checkExpectationRefs(
  expectations: readonly { readonly metric: MetricRef }[],
  project: Project,
): void {
  const names = namesOf(project);
  expectations.forEach(({ metric }, i) => {
    const id =
      metric.scope === "object"
        ? metric.objectId
        : metric.scope === "entityType"
          ? metric.entityTypeId
          : null;
    if (id !== null && !names.has(id)) {
      throw new TorvelError(
        "invalid_input",
        `expect[${i}].metric: the model has no ${metric.scope === "object" ? "object" : "entity type"} "${id}" (model.inspect lists them).`,
      );
    }
  });
}

const sig4 = (x: number) => Number(x.toPrecision(4));

function measured(e: Estimate | undefined): ExpectationCheck["measured"] {
  if (e === undefined || e.kind === "empty") return { mean: null, ci95: null, n: 0 };
  if (e.kind === "insufficient") return { mean: e.mean, ci95: null, n: 1 };
  return { mean: e.mean, ci95: { lower: e.ci.lower, upper: e.ci.upper }, n: e.n };
}

function expectedText(b: RunExpectation | ArmExpectation): string {
  return [
    b.min === undefined ? null : `≥ ${b.min}`,
    b.max === undefined ? null : `≤ ${b.max}`,
    b.ciExcludes === undefined ? null : `95% CI excludes ${b.ciExcludes}`,
  ]
    .filter((t) => t !== null)
    .join(", ");
}

function judge(
  b: RunExpectation | ArmExpectation,
  m: ExpectationCheck["measured"],
): { ok: boolean; reason: string | null } {
  if (m.mean === null) return { ok: false, reason: "no value was measured" };
  const mean = sig4(m.mean);
  if (b.min !== undefined && m.mean < b.min)
    return { ok: false, reason: `mean ${mean} is below ${b.min}` };
  if (b.max !== undefined && m.mean > b.max)
    return { ok: false, reason: `mean ${mean} is above ${b.max}` };
  if (b.ciExcludes !== undefined) {
    if (m.ci95 === null)
      return { ok: false, reason: "a confidence interval needs at least 2 replications" };
    const { lower: lo, upper: hi } = m.ci95;
    if (lo <= b.ciExcludes && b.ciExcludes <= hi) {
      return {
        ok: false,
        reason: `95% CI [${sig4(lo)}, ${sig4(hi)}] contains ${b.ciExcludes}`,
      };
    }
  }
  return { ok: true, reason: null };
}

function report(checks: ExpectationCheck[]): ExpectationReport {
  return { ok: checks.every((c) => c.ok), checks };
}

/** Checks a run's expectations against its completed replications. */
export function checkRun(
  expectations: readonly RunExpectation[],
  replications: readonly ReplicationResult[],
  project: Project,
): ExpectationReport {
  const names = namesOf(project);
  return report(
    expectations.map((x) => {
      const values = replications
        .map((r) => readMetric(r, x.metric))
        .filter((v): v is number => v !== null);
      const m = measured(estimate(values));
      return {
        metric: metricKey(x.metric),
        label: label(x.metric, names),
        arm: null,
        of: "mean" as const,
        measured: m,
        expected: expectedText(x),
        ...judge(x, m),
      };
    }),
  );
}

/** Checks an experiment's expectations against the arm each one names. */
export function checkExperiment(
  expectations: readonly ArmExpectation[],
  result: ExperimentResult,
  baseline: ScenarioRef,
  project: Project,
): ExpectationReport {
  const names = namesOf(project);
  return report(
    expectations.map((x) => {
      const armId = x.arm ?? baseline;
      const key = metricKey(x.metric);
      const arm = result.arms.find((a) => a.id === armId);
      const summary = arm?.summaries.find((s) => s.metric === key);
      const m = measured(x.of === "mean" ? summary?.estimate : summary?.difference?.estimate);
      const base = {
        metric: key,
        label: label(x.metric, names),
        arm: armId,
        of: x.of,
        measured: m,
        expected: expectedText(x),
      };
      if (arm === undefined) return { ...base, ok: false, reason: `no arm "${armId}"` };
      return { ...base, ...judge(x, m) };
    }),
  );
}

/** Metrics the experiment must summarise so its expectations can be checked. */
export function expectedMetrics(expectations: readonly { readonly metric: MetricRef }[]) {
  return expectations.map((x) => x.metric);
}

/** The alert for a missed expectation; null when every check passed. */
export function expectationAlert(r: ExpectationReport, kept: string): Alert {
  const missed = r.checks.filter((c) => !c.ok);
  if (missed.length === 0) return null;
  const listed = missed
    .map(
      (c) =>
        `${c.arm === null ? "" : `${c.arm}: `}${c.label}${c.of === "difference" ? " (difference vs baseline)" : ""} expected ${c.expected}, but ${c.reason}`,
    )
    .join("; ");
  return `${missed.length} of ${r.checks.length} expectation${r.checks.length === 1 ? "" : "s"} missed: ${listed}. ${kept}`;
}
