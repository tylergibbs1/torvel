import type { RunGlyph } from "@torvel/ui";
import { useMemo } from "react";
import { isLiveStatus } from "../data/status-sets.ts";
import type { RunFailure, RunFailureReason, RunOutcome } from "../data/types.ts";
import { useRun } from "./run-store.ts";

/**
 * A run as the UI shows it. `idle` means no run exists (nothing to show); every other phase has
 * a RunStatusGlyph, and a failed one always knows why.
 */
export type RunPhase =
  | { readonly kind: "idle" }
  | { readonly kind: Exclude<RunGlyph, "failed"> }
  | { readonly kind: "failed"; readonly failure: RunFailure };

export type RunPhaseKind = RunPhase["kind"];

/** Every phase, for tests that render each one. `satisfies` plus the check below keep it complete. */
export const RUN_PHASE_KINDS = [
  "idle",
  "starting",
  "running",
  "paused",
  "finished",
  "stopped",
  "failed",
] as const satisfies readonly RunPhaseKind[];
type Missing = Exclude<RunPhaseKind, (typeof RUN_PHASE_KINDS)[number]>;
const complete: Missing extends never ? true : Missing = true;
void complete;

export function runPhaseOf(outcome: RunOutcome | null): RunPhase {
  if (outcome === null) return { kind: "idle" };
  switch (outcome.status) {
    case "ready":
      return { kind: "idle" };
    case "starting":
    case "running":
    case "paused":
      return { kind: outcome.status };
    case "completed":
      return { kind: "finished" };
    case "cancelled":
      return { kind: "stopped" };
    case "failed":
      return { kind: "failed", failure: outcome.failure };
  }
}

/** True while the run can still change: the live states that lock nothing but read as "in a run". */
export function runIsLive(phase: RunPhase): boolean {
  switch (phase.kind) {
    case "idle":
    case "finished":
    case "stopped":
    case "failed":
      return false;
    case "starting":
    case "running":
    case "paused":
      return isLiveStatus(phase.kind);
  }
}

/** The current run's phase; a new object only when the phase (or its failure) changes. */
export function useRunPhase(): RunPhase {
  const status = useRun((s) => s.slow?.status ?? null);
  const reason = useRun((s): RunFailureReason | null => s.slow?.failure?.reason ?? null);
  const message = useRun((s) => s.slow?.failure?.message ?? null);
  return useMemo(() => {
    if (status === null) return { kind: "idle" };
    if (status === "failed")
      return runPhaseOf({
        status,
        failure: { reason: reason ?? "engine", message: message ?? "" },
      });
    return runPhaseOf({ status });
  }, [status, reason, message]);
}
