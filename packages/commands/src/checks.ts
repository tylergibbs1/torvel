import {
  MetricRef,
  OBJECT_KIND_LABELS,
  type ObjectKind,
  ScenarioRef,
  Severity,
  ValidationIssue,
} from "@torvel/contracts";
import { z } from "zod";

/**
 * Checks built into write and run calls, so "it returned ok" is not mistaken
 * for "it did what was meant": an edit reports the validation issues it
 * introduced, and a run reports whether the KPIs met the caller's `expect`.
 * Browser-safe: zod and contracts only.
 */

/**
 * Set when the call did its work but the outcome needs attention: an edit
 * introduced validation issues, or a run missed an expectation. The change or
 * run is kept. MCP reports such a call as an error (code check_failed,
 * applied: true) that leads with this text; the CLI exits with code 3.
 */
export const Alert = z
  .string()
  .min(1)
  .nullable()
  .describe(
    "Null when everything checked out. Otherwise what needs attention; the change or run was kept, so do not send the call again.",
  );
export type Alert = z.infer<typeof Alert>;

/** A validation issue that an edit introduced, with the object's name next to its id. */
export const NewIssue = z
  .object({
    severity: Severity,
    code: ValidationIssue.shape.code,
    /** The validator's message with objects named, e.g. `Service "Inspection" has no outgoing connection`. */
    message: z.string(),
    objectId: z.string().nullable(),
    /** The object's name in the edited model; null for model-wide issues or unknown ids. */
    object: z.string().nullable(),
    /** Field path joined with dots, e.g. `processTime.mean`. */
    field: z.string().nullable(),
  })
  .strict();
export type NewIssue = z.infer<typeof NewIssue>;

const issueKey = (i: ValidationIssue) =>
  [i.severity, i.code, i.objectId ?? "", (i.path ?? []).join("."), i.message].join("\u0000");

const isKind = (k: string): k is ObjectKind => Object.hasOwn(OBJECT_KIND_LABELS, k);

/**
 * A validator message with object ids replaced by names: `processor "proc_a"`
 * becomes `Service "Assembly"`, and a quoted id becomes the quoted name.
 */
export function nameObjects(message: string, names: ReadonlyMap<string, string>): string {
  return message
    .replace(/\b([a-z][A-Za-z]*) "([^"]+)"/g, (whole, kind: string, id: string) => {
      const name = names.get(id);
      return isKind(kind) && name !== undefined
        ? `${OBJECT_KIND_LABELS[kind].label} "${name}"`
        : whole;
    })
    .replace(/"([^"]+)"/g, (whole, id: string) => {
      const name = names.get(id);
      return name === undefined ? whole : `"${name}"`;
    });
}

/** Issues in `after` that `before` did not have (counted, so a second copy of an issue is new). */
export function newIssues(
  before: readonly ValidationIssue[],
  after: readonly ValidationIssue[],
  objects: readonly { readonly id: string; readonly name: string }[],
): NewIssue[] {
  const seen = new Map<string, number>();
  for (const i of before) seen.set(issueKey(i), (seen.get(issueKey(i)) ?? 0) + 1);
  const names = new Map(objects.map((o) => [o.id, o.name]));
  const added: NewIssue[] = [];
  for (const i of after) {
    const left = seen.get(issueKey(i)) ?? 0;
    if (left > 0) {
      seen.set(issueKey(i), left - 1);
      continue;
    }
    added.push({
      severity: i.severity,
      code: i.code,
      message: nameObjects(i.message, names),
      objectId: i.objectId ?? null,
      object: i.objectId === undefined ? null : (names.get(i.objectId) ?? null),
      field: i.path && i.path.length > 0 ? i.path.join(".") : null,
    });
  }
  return added;
}

const MAX_ALERT_ISSUES = 5;

/** The alert for an edit that introduced issues, naming objects by name; null when none. */
export function newIssuesAlert(revision: number, issues: readonly NewIssue[]): Alert {
  if (issues.length === 0) return null;
  const errors = issues.filter((i) => i.severity === "error").length;
  const counts = [
    errors > 0 ? `${errors} error${errors === 1 ? "" : "s"}` : null,
    issues.length > errors
      ? `${issues.length - errors} warning${issues.length - errors === 1 ? "" : "s"}`
      : null,
  ]
    .filter((c) => c !== null)
    .join(" and ");
  const listed = issues
    .slice(0, MAX_ALERT_ISSUES)
    .map((i) => {
      const field = i.field ? ` (${i.field})` : "";
      return `${i.message}${field}`;
    })
    .join("; ");
  const more =
    issues.length > MAX_ALERT_ISSUES ? `; and ${issues.length - MAX_ALERT_ISSUES} more` : "";
  return `Applied as revision ${revision}, but the edit introduced ${counts}: ${listed}${more}. Fix forward with another edit, or undo it (history.undo).`;
}

// ------------------------------------------------------------------ expectations

const Bounds = {
  min: z.number().finite().optional().describe("The mean must be at least this."),
  max: z.number().finite().optional().describe("The mean must be at most this."),
  ciExcludes: z
    .number()
    .finite()
    .optional()
    .describe(
      "The 95% confidence interval must not contain this value (needs 2+ replications), e.g. 0 for a difference that is real.",
    ),
};

type BoundsInput = {
  min?: number | undefined;
  max?: number | undefined;
  ciExcludes?: number | undefined;
};

const hasBound = (e: BoundsInput) =>
  e.min !== undefined || e.max !== undefined || e.ciExcludes !== undefined;
const ordered = (e: BoundsInput) => e.min === undefined || e.max === undefined || e.min <= e.max;
const BOUND_MESSAGE = "Give at least one of min, max or ciExcludes.";
const ORDER_MESSAGE = "min must not exceed max.";

/** A KPI assertion on a simulation run, checked when the run finishes. */
export const RunExpectation = z
  .object({ metric: MetricRef, ...Bounds })
  .strict()
  .refine(hasBound, BOUND_MESSAGE)
  .refine(ordered, ORDER_MESSAGE);
export type RunExpectation = z.infer<typeof RunExpectation>;

/** A KPI assertion on one arm of an experiment, checked when the experiment finishes. */
export const ArmExpectation = z
  .object({
    metric: MetricRef,
    arm: ScenarioRef.optional().describe("Candidate or baseline id; default the baseline."),
    of: z
      .enum(["mean", "difference"])
      .default("mean")
      .describe(
        '"mean": the arm\'s mean. "difference": the arm minus the baseline, paired by seed (unadjusted 95% interval).',
      ),
    ...Bounds,
  })
  .strict()
  .refine(hasBound, BOUND_MESSAGE)
  .refine(ordered, ORDER_MESSAGE);
export type ArmExpectation = z.infer<typeof ArmExpectation>;

export const ExpectationCheck = z
  .object({
    /** Metric key, e.g. `object.proc_cutting.utilizationCalendar`. */
    metric: z.string(),
    /** The metric with object names, e.g. `Cutting utilizationCalendar`. */
    label: z.string(),
    arm: ScenarioRef.nullable(),
    of: z.enum(["mean", "difference"]),
    measured: z
      .object({
        mean: z.number().nullable(),
        ci95: z.object({ lower: z.number(), upper: z.number() }).strict().nullable(),
        n: z.number().int().nonnegative(),
      })
      .strict(),
    expected: z.string(),
    ok: z.boolean(),
    /** Why it failed; null when ok. */
    reason: z.string().nullable(),
  })
  .strict();
export type ExpectationCheck = z.infer<typeof ExpectationCheck>;

export const ExpectationReport = z
  .object({ ok: z.boolean(), checks: z.array(ExpectationCheck) })
  .strict();
export type ExpectationReport = z.infer<typeof ExpectationReport>;
