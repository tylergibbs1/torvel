import type { RunGlyph } from "@torvel/ui";
import { useMemo } from "react";
import type { RunFailure, RunFailureReason, RunOutcome, RunStatus } from "../data/types.ts";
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

/**
 * Which phases can still change: the one definition of "live". Ask `runIsLive` or `isLiveStatus`;
 * a hand-written `status === "running" || …` drifts (one copy left out "starting", so Step
 * restarted a run that was still starting).
 */
const LIVE: { readonly [K in RunPhaseKind]: boolean } = {
  idle: false,
  starting: true,
  running: true,
  paused: true,
  finished: false,
  stopped: false,
  failed: false,
};

/** True while the run can still change: the live states that lock nothing but read as "in a run". */
export const runIsLive = (phase: RunPhase): boolean => LIVE[phase.kind];

/** `runIsLive` for a raw run status, where no phase is at hand. */
export const isLiveStatus = (status: RunStatus | null): boolean =>
  status !== null && status !== "failed" && runIsLive(runPhaseOf({ status }));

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
