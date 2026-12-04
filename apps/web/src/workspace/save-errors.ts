import type { ErrorCode } from "@torvel/contracts";
import { ServerError, type TransportCode } from "../data/server/client.ts";

/** What went wrong, in terms a user can act on. */
export type SaveProblem = "conflict" | "offline" | "folder" | "noFolder" | "invalid" | "other";

/** Next steps a failed save can offer. */
export type SaveStep = "retry" | "saveAs" | "reveal";

/**
 * Every error code the server or the connection can report, mapped to a
 * problem the user can act on. A Record over the code union, so a new code
 * fails to compile until someone decides what it means for saving.
 */
const PROBLEM: Readonly<Record<ErrorCode | TransportCode, SaveProblem>> = {
  conflict: "conflict",
  unsaved_changes: "conflict",
  disconnected: "offline",
  timeout: "offline",
  closed: "offline",
  unauthorized: "offline",
  io_error: "folder",
  permission_denied: "folder",
  unsafe_path: "folder",
  too_large: "folder",
  no_project: "noFolder",
  not_available: "noFolder",
  invalid_input: "invalid",
  validation_failed: "invalid",
  malformed_file: "invalid",
  unsupported_schema: "invalid",
  unknown_scenario: "invalid",
  livelock: "other",
  deadlock: "other",
  fluid_mixed: "other",
  expression_failed: "other",
  cancelled: "other",
  internal: "other",
  unknown_command: "other",
  not_found: "other",
  approval_rejected: "other",
  approval_timeout: "other",
  presence_required: "other",
  command_disabled: "other",
  // Saving runs no checks and waits on no job, so neither reaches a save.
  check_failed: "other",
  still_running: "other",
  // Only view.capture reports it, never a save.
  no_view: "other",
  // A viewer-mode project refuses saves; there is no folder problem to fix.
  read_only: "other",
  bad_response: "other",
};

/** The steps worth offering for each problem, most useful first. */
const STEPS: Readonly<Record<SaveProblem, readonly SaveStep[]>> = {
  conflict: ["retry"],
  offline: ["retry"],
  folder: ["saveAs", "reveal", "retry"],
  noFolder: ["saveAs"],
  invalid: ["retry"],
  other: ["retry", "saveAs"],
};

export interface SaveFailure {
  readonly problem: SaveProblem;
  readonly steps: readonly SaveStep[];
}

/**
 * Reads a failed save as a problem and the next steps available here: picking
 * another folder and revealing the current one need the desktop app and a folder.
 */
export function saveFailure(
  err: unknown,
  can: { readonly pickFolder: boolean; readonly folder: string | null },
): SaveFailure {
  const problem = err instanceof ServerError ? PROBLEM[err.code] : "other";
  const steps = STEPS[problem].filter(
    (s) =>
      (s !== "saveAs" || can.pickFolder) &&
      (s !== "reveal" || (can.pickFolder && can.folder !== null)),
  );
  return { problem, steps: steps.length > 0 ? steps : ["retry"] };
}
