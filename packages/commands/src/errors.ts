import { type ErrorCode, type ErrorInfo, TorvelError } from "@torvel/contracts";
import type { z } from "zod";

export function fail(code: ErrorCode, message: string): never {
  throw new TorvelError(code, message);
}

export function invalidInput(zodError: z.ZodError, what: string): TorvelError {
  return new TorvelError(
    "invalid_input",
    `Invalid input for ${what}: ${zodError.issues
      .slice(0, 3)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ")}`,
    zodError.issues.map((i) => ({
      severity: "error" as const,
      code: "schema" as const,
      message: `${i.path.join(".") || "(root)"}: ${i.message}`,
      path: i.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
    })),
  );
}

/** Any thrown value as wire error info; unknown failures become `internal`. */
export function toErrorInfo(err: unknown): ErrorInfo {
  if (err instanceof TorvelError) return err.toInfo();
  const message = err instanceof Error ? err.message : String(err);
  return { code: "internal", message: `Internal error: ${message}` };
}

/**
 * What a caller should do about an error. `fix_input`: change the input and
 * call again. `reread_then_retry`: read the current state first. `retry_later`:
 * the same call may succeed later. `ask_user`: only the user can unblock it.
 * `stop`: do not retry.
 */
export type Retry = "fix_input" | "reread_then_retry" | "retry_later" | "ask_user" | "stop";

export interface Recovery {
  readonly retry: Retry;
  /** The next step, naming the command to call. */
  readonly next: string;
}

/** Total over error codes: a new code fails to compile until it says how to recover. */
const RECOVERY: Readonly<Record<ErrorCode, Recovery>> = {
  invalid_input: {
    retry: "fix_input",
    next: "Fix the fields named in the message; catalog.list with name shows the input schema and examples.",
  },
  validation_failed: {
    retry: "fix_input",
    next: "Fix the issues listed (each names an objectId and field path), check with model.validate, then retry.",
  },
  unknown_scenario: { retry: "fix_input", next: "scenario.list shows the scenario ids." },
  livelock: {
    retry: "fix_input",
    next: "The model loops without advancing time; check routing and zero-duration cycles with model.validate.",
  },
  deadlock: {
    retry: "fix_input",
    next: "The objects, vehicles or units the message names wait for each other round a loop; give the loop an exit or more room, let fewer entities in, add units or vehicles, or for zones make a segment one-way or add a passing place, with model.apply, then run again.",
  },
  fluid_mixed: {
    retry: "fix_input",
    next: "Two products met in the tank or pipe the message names; let it empty first (a threshold that closes a valve), route the second product elsewhere, or blend them with a blender, using model.apply, then run again.",
  },
  expression_failed: {
    retry: "fix_input",
    next: "An expression in the named field gave a value the run cannot use; read the message, fix the expression or its data with model.apply, and check it with model.validate.",
  },
  cancelled: {
    retry: "stop",
    next: "The job was cancelled; start it again if it is still wanted.",
  },
  internal: {
    retry: "stop",
    next: "Unexpected failure; report it to the user with the message. Read the state (project.info) before assuming anything changed.",
  },
  unknown_command: {
    retry: "fix_input",
    next: "Use the closest name the message gives; otherwise catalog.list lists every command.",
  },
  not_found: {
    retry: "reread_then_retry",
    next: "List what exists first (model.inspect for objects, results.list for runs and experiments, scenario.list for scenarios).",
  },
  no_project: {
    retry: "fix_input",
    next: "Open one with project.open or sample.open, or create one with project.new.",
  },
  conflict: {
    retry: "reread_then_retry",
    next: "Someone else changed the model. Re-read it (model.inspect or project.info), check your edit still makes sense, then retry with the new expectedRevision.",
  },
  unsaved_changes: {
    retry: "ask_user",
    next: "Ask the user whether to save (project.save) or discard (discardUnsaved: true) the open project's changes.",
  },
  permission_denied: {
    retry: "ask_user",
    next: "Ask the user to grant the scope named in the message (a new agent token with it, or --allow for a local MCP server). Do not retry until then.",
  },
  approval_rejected: {
    retry: "ask_user",
    next: "The user rejected this call. Ask them what they want instead; do not resend it unchanged.",
  },
  approval_timeout: {
    retry: "ask_user",
    next: "Nobody approved the call in time. Tell the user it is waiting in Torvel (Agent activity), then call again once they are there.",
  },
  presence_required: { retry: "ask_user", next: "Only the user can do this, in the desktop app." },
  unauthorized: {
    retry: "ask_user",
    next: "The agent token is missing, wrong or revoked; ask the user for a new one.",
  },
  unsupported_schema: {
    retry: "stop",
    next: "The project was written by a newer Torvel; ask the user to update Torvel.",
  },
  malformed_file: {
    retry: "ask_user",
    next: "The file is damaged; ask the user, or open its crash-recovery copy with project.open recover: true.",
  },
  unsafe_path: {
    retry: "fix_input",
    next: "Use a path inside the allowed folders: the project folder (not its hidden files or node_modules) or a --root folder. If the user wants another folder in reach, they add --root <dir> to the server args in their MCP client config and restart.",
  },
  too_large: {
    retry: "fix_input",
    next: 'Ask for less (a smaller limit, one object, or responseFormat "concise").',
  },
  io_error: {
    retry: "retry_later",
    next: "A file operation failed; check the path exists and is writable, then retry.",
  },
  not_available: { retry: "stop", next: "This build of Torvel cannot do that." },
  check_failed: {
    retry: "stop",
    next: "The change or run was kept (applied: true); do not send the call again. Read the message, then fix forward with a new call, or undo an edit with history.undo.",
  },
  still_running: {
    retry: "retry_later",
    next: "Do not start it again: it will finish on its own and keep its results. Call job.status with the jobId until it is done.",
  },
  command_disabled: {
    retry: "reread_then_retry",
    next: "The message says why; change that state first.",
  },
  no_view: {
    retry: "ask_user",
    next: "Use the text view in the message, or read it yourself: workspace.get (tab and selection) and model.inspect (objects and connections). To see pictures, ask the user to open the Torvel app and connect you to it (torvel mcp --connect with an agent token).",
  },
  read_only: {
    retry: "ask_user",
    next: "The project is open in viewer mode: run, inspect and export it, but do not edit it. If the user wants changes, they reopen it with project.open without readOnly.",
  },
};

export function recoveryFor(code: ErrorCode): Recovery {
  return RECOVERY[code];
}

/** The error shape agents see on MCP and in CLI JSON: the wire error plus how to recover. */
export type AgentError = ErrorInfo & Recovery;

export function agentError(info: ErrorInfo): AgentError {
  return { ...info, ...RECOVERY[info.code] };
}
