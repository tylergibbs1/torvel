import type { WorkspaceSource } from "../data/source.ts";
import type { RunStatus } from "../data/types.ts";
import { timings } from "../lib/timings.ts";
import { panelCollapsed } from "../state/panels.ts";
import { useUi, type WorkspaceTab } from "../state/ui-store.ts";

const CANVASES: ReadonlySet<WorkspaceTab> = new Set(["process", "layout", "3d"]);

/**
 * Starts the timings whose cause is a store or source event (lib/timings.ts); each view ends its
 * own when it draws the result. A timing whose result the user is not looking at is not started.
 */
export function wireTimings(source: Pick<WorkspaceSource, "subscribeRun" | "subscribeResults">) {
  if (!CANVASES.has(useUi.getState().tab)) timings.cancel("projectOpen");
  const offTab = useUi.subscribe((s, prev) => {
    if (s.tab === prev.tab) return;
    if (s.tab === "3d") timings.start("view3d");
    else timings.cancel("view3d");
  });
  let status: RunStatus | null = null;
  const offRun = source.subscribeRun((frame) => {
    const next = frame?.status ?? null;
    const ui = useUi.getState();
    // The final KPIs show in the collapsed strip, or in the Run tab of the open dock.
    const shown = panelCollapsed(ui.panels, "dock") || ui.dockTab === "run";
    if (next === "completed" && status !== "completed" && shown) timings.start("runResults");
    status = next;
  });
  const offResults = source.subscribeResults((results) => {
    if (results !== null && useUi.getState().tab === "results") timings.start("experimentVerdict");
  });
  return () => {
    offTab();
    offRun();
    offResults();
  };
}
