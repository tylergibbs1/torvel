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
  /**
   * A what-if parameter's helper line: where its saved value comes from ("Project: 2", or the
   * scenario's own), then its bounds, or the value the current or last run started with when the
   * next run will differ.
   */
  readonly parameter: (p: ViewerParameterState, scenarioName: string) => string;
  /** The value a what-if parameter's own form field shows: what the run going now uses. */
  readonly inRun: (p: ViewerParameterState) => number | null;
}

function line(p: ViewerParameterState, scenarioName: string, detail: string): string {
  const value = p.saved ?? "—";
  const ref =
    p.savedIn === "scenario"
      ? t("viewer.params.refScenario", { scenario: scenarioName, value })
      : t("viewer.params.refProject", { value });
  return t("viewer.params.line", { ref, detail });
}

const bounds = (p: ViewerParameterState) =>
  t(p.range.integer ? "viewer.params.rangeWhole" : "viewer.params.range", {
    min: p.range.min,
    max: p.range.max,
  });

const resting = (p: ViewerParameterState, scenarioName: string) => line(p, scenarioName, bounds(p));

/** The run kept the value it started with; say so when the next one will differ. */
const versusRun =
  (key: "viewer.params.thisRun" | "viewer.params.lastRun") =>
  (p: ViewerParameterState, scenarioName: string) =>
    p.lastRun !== null && p.value !== null && p.lastRun !== p.value
      ? line(p, scenarioName, t(key, { ran: p.lastRun }))
      : resting(p, scenarioName);

const next = (p: ViewerParameterState) => p.value;
const ran = (p: ViewerParameterState) => p.lastRun ?? p.value;

const IDLE: RunCopy = { runNote: () => null, parameter: resting, inRun: next };
const GOING: RunCopy = {
  runNote: (access) => (access === "edit" ? t("props.live.nextRun") : null),
  parameter: versusRun("viewer.params.thisRun"),
  inRun: ran,
};
const OVER: RunCopy = {
  runNote: () => null,
  parameter: versusRun("viewer.params.lastRun"),
  inRun: next,
};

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
