import type { RunFailure, RunFailureReason } from "../types.ts";
import { ServerError } from "./client.ts";

/** Which failure a server error code stands for; anything unlisted is the engine's own error. */
const REASON: Readonly<Partial<Record<ServerError["code"], RunFailureReason>>> = {
  bad_response: "mismatch",
  disconnected: "disconnected",
  closed: "disconnected",
  timeout: "timeout",
  invalid_input: "rejected",
  validation_failed: "rejected",
  conflict: "rejected",
  no_project: "rejected",
  unknown_scenario: "rejected",
  unauthorized: "rejected",
};

/** A run's failure from whatever was thrown, with every server issue kept in the message. */
export function runFailure(err: unknown): RunFailure {
  if (!(err instanceof ServerError))
    return { reason: "engine", message: err instanceof Error ? err.message : String(err) };
  const issues = err.issues.map((i) => i.message);
  return {
    reason: REASON[err.code] ?? "engine",
    message: [err.message, ...issues].join("\n"),
  };
}
