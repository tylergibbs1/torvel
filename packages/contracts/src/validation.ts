import { z } from "zod";

export const IssueCode = z.enum([
  "schema",
  "unit_mismatch",
  "duplicate_id",
  "unknown_reference",
  "missing_entity_type",
  "invalid_connection",
  "unconnected_output",
  "multiple_outputs",
  "unreachable",
  "no_source",
  "zero_duration_cycle",
  "zero_duration",
  "invalid_distribution",
  "invalid_schedule",
  "invalid_router",
  "unsatisfiable_resource",
  "attribute_mismatch",
  "unused",
  "invalid_run_settings",
  "unrepresentable_duration",
  "layout_mismatch",
  "missing_path",
  "layout_overlap",
  "unaccepted_entity_type",
  "invalid_timeout",
  "moving_resource",
  "invalid_expression",
  "invalid_arrivals",
  "no_route",
  "invalid_conveyor",
  /** A fleet or Fleet Transport that cannot run: unplaced, unconnected or without its fleet. */
  "invalid_fleet",
  /** A rack, order picking, crane or lift that cannot run: unplaced, unconnected, a bad table or slot. */
  "invalid_storage",
  /** A fluid network that cannot run: a loop, a missing input or output, mixed units, a bad recipe. */
  "invalid_fluid",
  /** A rail yard, train or Rail Transport that cannot run: broken track, bad start, unknown track. */
  "invalid_rail",
]);
export type IssueCode = z.infer<typeof IssueCode>;

export const Severity = z.enum(["error", "warning"]);
export type Severity = z.infer<typeof Severity>;

/** `objectId` is a plain string because the issue may be that the id itself is invalid. */
export const ValidationIssue = z
  .object({
    severity: Severity,
    code: IssueCode,
    message: z.string(),
    objectId: z.string().optional(),
    path: z.array(z.union([z.string(), z.number()])).optional(),
  })
  .strict();
export type ValidationIssue = z.infer<typeof ValidationIssue>;
