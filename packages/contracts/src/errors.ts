import { z } from "zod";
import { ValidationIssue } from "./validation.ts";

export const ErrorCode = z.enum([
  "invalid_input",
  "validation_failed",
  "unknown_scenario",
  "livelock",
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
  "unauthorized",
  "unsupported_schema",
  "malformed_file",
  "unsafe_path",
  "too_large",
  "io_error",
  "not_available",
  "command_disabled",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorInfo = z
  .object({
    code: ErrorCode,
    message: z.string(),
    issues: z.array(ValidationIssue).optional(),
  })
  .strict();
export type ErrorInfo = z.infer<typeof ErrorInfo>;

/** The single error type crossing package boundaries. */
export class UnbuiltError extends Error {
  readonly code: ErrorCode;
  readonly issues: readonly ValidationIssue[];

  constructor(code: ErrorCode, message: string, issues: readonly ValidationIssue[] = []) {
    super(message);
    this.name = "UnbuiltError";
    this.code = code;
    this.issues = issues;
  }

  toInfo(): ErrorInfo {
    return this.issues.length > 0
      ? { code: this.code, message: this.message, issues: [...this.issues] }
      : { code: this.code, message: this.message };
  }
}
