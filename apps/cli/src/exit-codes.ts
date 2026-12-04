import type { ErrorCode } from "@torvel/contracts";

/**
 * Process exit codes. Every error code maps to one (the Record type makes a
 * new error code a compile error here until it is assigned).
 *
 *   0 ok · 1 internal/io · 2 usage or invalid input · 3 validation failed
 *   4 not found / no project · 5 conflict / unsaved changes
 *   6 permission or path refused · 7 unreadable or unsupported file
 *   8 run cancelled or failed
 */
export const EXIT = {
  ok: 0,
  internal: 1,
  usage: 2,
  validation: 3,
  notFound: 4,
  conflict: 5,
  refused: 6,
  file: 7,
  run: 8,
} as const;

export const EXIT_CODE_FOR: Readonly<Record<ErrorCode, number>> = {
  invalid_input: EXIT.usage,
  unknown_command: EXIT.usage,
  validation_failed: EXIT.validation,
  unknown_scenario: EXIT.notFound,
  not_found: EXIT.notFound,
  no_project: EXIT.notFound,
  conflict: EXIT.conflict,
  unsaved_changes: EXIT.conflict,
  permission_denied: EXIT.refused,
  approval_rejected: EXIT.refused,
  approval_timeout: EXIT.refused,
  presence_required: EXIT.refused,
  unauthorized: EXIT.refused,
  unsafe_path: EXIT.refused,
  command_disabled: EXIT.refused,
  malformed_file: EXIT.file,
  unsupported_schema: EXIT.file,
  too_large: EXIT.file,
  cancelled: EXIT.run,
  livelock: EXIT.run,
  deadlock: EXIT.run,
  fluid_mixed: EXIT.run,
  expression_failed: EXIT.run,
  not_available: EXIT.internal,
  io_error: EXIT.internal,
  internal: EXIT.internal,
  check_failed: EXIT.validation,
  still_running: EXIT.run,
  no_view: EXIT.notFound,
  read_only: EXIT.refused,
};
