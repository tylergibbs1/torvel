import type { ViewerParameterState } from "@torvel/contracts";
import type { ProjectAccess } from "../data/source.ts";
import { isEndedStatus, isLiveStatus } from "../data/status-sets.ts";
import type { RunStatus } from "../data/types.ts";
import { t } from "../locales/t.ts";

/** Where the run is, as Properties words it: none yet, going, or over. */
export type RunPhase = "idle" | "running" | "ended";

export function runPhase(status: RunStatus | null): RunPhase {
  if (isLiveStatus(status)) return "running";
  return isEndedStatus(status) ? "ended" : "idle";
}

interface PhaseCopy {
  /**
   * The line under the run's state in Properties, or null. It may promise that edits apply to
   * the next run only where edits are possible: read-only, every field but the what-ifs is
   * locked, and each what-if row says itself which value the run kept.
   */
  readonly runNote: (access: ProjectAccess["kind"]) => string | null;
  /** A what-if parameter's helper line. */
  readonly parameter: (p: ViewerParameterState) => string;
}

/** Changed from saved: what it was; else its bounds. */
function resting(p: ViewerParameterState): string {
  if (p.changed) return t("viewer.params.saved", { value: p.saved ?? "—" });
  const bounds = { min: p.range.min, max: p.range.max };
  return t(p.range.integer ? "viewer.params.rangeWhole" : "viewer.params.range", bounds);
}

/** The run kept the value it started with; say so when the next one will differ. */
const versusRun =
  (key: "viewer.params.thisRun" | "viewer.params.lastRun") => (p: ViewerParameterState) =>
    p.lastRun !== null && p.value !== null && p.lastRun !== p.value
      ? t(key, { ran: p.lastRun, next: p.value })
      : resting(p);

/** The copy for each phase; a new phase fails to compile until it has its own. */
const COPY: { readonly [P in RunPhase]: PhaseCopy } = {
  idle: { runNote: () => null, parameter: resting },
  running: {
    runNote: (access) => (access === "edit" ? t("props.live.nextRun") : null),
    parameter: versusRun("viewer.params.thisRun"),
  },
  ended: { runNote: () => null, parameter: versusRun("viewer.params.lastRun") },
};

export const phaseCopy = (phase: RunPhase): PhaseCopy => COPY[phase];
