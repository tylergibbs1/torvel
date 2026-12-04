import { z } from "zod";
import { ValidationIssue } from "./validation.ts";

export const ErrorCode = z.enum([
  "invalid_input",
  "validation_failed",
  "unknown_scenario",
  "livelock",
  /**
   * Objects, vehicles or units wait for each other round a loop, so nothing in it can move
   * again; the message names each wait of the loop.
   */
  "deadlock",
  /** A tank or pipe received a second product while it held another; the message names both. */
  "fluid_mixed",
  /** An expression failed during a run (a negative duration, a value the entity lacks). */
  "expression_failed",
  "cancelled",
  "internal",
  // Command, persistence and transport errors shared by GUI, CLI and MCP.
  "unknown_command",
  "not_found",
  "no_project",
  "conflict",
  "unsaved_changes",
  "permission_denied",
  "approval_rejected",
  "approval_timeout",
  /** A privileged GUI command arrived without a valid, unused human-presence proof. */
  "presence_required",
  "unauthorized",
  "unsupported_schema",
  "malformed_file",
  "unsafe_path",
  "too_large",
  "io_error",
  "not_available",
  "command_disabled",
  /** The call did its work, but a check built into it failed (new validation issues, a missed `expect`). */
  "check_failed",
  /** A waited call outlived the wait limit; the job carries on and finishes on its own. */
  "still_running",
  /** No Torvel window could render the view (none is open, or it did not answer). */
  "no_view",
  /** The project is open read-only (viewer mode); edits and saves are refused. */
  "read_only",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorInfo = z
  .object({
    code: ErrorCode,
    message: z.string(),
    issues: z.array(ValidationIssue).optional(),
    /**
     * Whether the call changed the session. Every failed write-scope command
     * says `false` (writes are atomic). `true` only with `check_failed`: the
     * change or run was kept although a check on it failed, so it must not be
     * sent again.
     */
    applied: z.boolean().optional(),
    /** The job a `still_running` call started; follow it instead of starting another. */
    jobId: z.string().optional(),
  })
  .strict()
  .refine((e) => e.applied !== true || e.code === "check_failed", {
    message: "applied: true is only for check_failed",
    path: ["applied"],
  })
  .refine((e) => (e.jobId !== undefined) === (e.code === "still_running"), {
    message: "jobId is set exactly for still_running",
    path: ["jobId"],
  });
export type ErrorInfo = z.infer<typeof ErrorInfo>;

/** The single error type crossing package boundaries. */
export class TorvelError extends Error {
  readonly code: ErrorCode;
  readonly issues: readonly ValidationIssue[];

  constructor(code: ErrorCode, message: string, issues: readonly ValidationIssue[] = []) {
    super(message);
    this.name = "TorvelError";
    this.code = code;
    this.issues = issues;
  }

  toInfo(): ErrorInfo {
    return this.issues.length > 0
      ? { code: this.code, message: this.message, issues: [...this.issues] }
      : { code: this.code, message: this.message };
  }
}
