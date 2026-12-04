import type { ViewerParameterState } from "@torvel/contracts";
import type { ProjectAccess } from "../data/source.ts";
import { t } from "../locales/t.ts";
import type { RunPhaseKind } from "../state/run-phase.ts";

/** What Properties says about editing in one run phase. */
interface RunCopy {
  /**
   * The line under the run's state, or null. It may promise that edits apply to the next run
   * only where edits are possible: read-only, every field but the what-ifs is locked, and each
   * what-if row says itself which value the run kept.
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

const IDLE: RunCopy = { runNote: () => null, parameter: resting };
const GOING: RunCopy = {
  runNote: (access) => (access === "edit" ? t("props.live.nextRun") : null),
  parameter: versusRun("viewer.params.thisRun"),
};
const OVER: RunCopy = { runNote: () => null, parameter: versusRun("viewer.params.lastRun") };

/** The copy for each run phase; a new phase fails to compile until it has its own. */
const COPY: { readonly [K in RunPhaseKind]: RunCopy } = {
  idle: IDLE,
  starting: GOING,
  running: GOING,
  paused: GOING,
  finished: OVER,
  stopped: OVER,
  failed: OVER,
};

export const runCopy = (phase: RunPhaseKind): RunCopy => COPY[phase];
