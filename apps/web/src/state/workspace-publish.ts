import type { AgentAccess, PublishedWorkspace } from "../data/source.ts";
import type { RunFrame } from "../data/types.ts";
import { latestThrottle } from "../lib/throttle.ts";
import { useRun } from "./run-store.ts";
import { useUi } from "./ui-store.ts";

type UiView = Pick<ReturnType<typeof useUi.getState>, "tab" | "selection" | "panels" | "scenario">;

/** What agents see through workspace.get, from the GUI's own state. Run time rounds to seconds. */
export function publishedWorkspace(ui: UiView, run: RunFrame | null): PublishedWorkspace {
  return {
    view: ui.tab,
    selection: ui.selection,
    panels: Object.entries(ui.panels.panels)
      .filter(([, p]) => !p.collapsed)
      .map(([id]) => id)
      .sort(),
    scenario: ui.scenario,
    run:
      run === null
        ? { status: "none", time: null }
        : { status: run.status, time: Math.max(0, Math.floor(run.time)) },
  };
}

const PUBLISH_MS = 250;

/** Publishes the workspace whenever what agents would read changes, at most 4×/s. Call once. */
export function wireWorkspacePublish(agents: AgentAccess | null): () => void {
  if (agents === null) return () => {};
  let last = "";
  let lastStatus: PublishedWorkspace["run"]["status"] | null = null;
  const throttle = latestThrottle<PublishedWorkspace>(PUBLISH_MS, (w) =>
    agents.publishWorkspace(w),
  );
  const update = () => {
    const next = publishedWorkspace(useUi.getState(), useRun.getState().slow);
    const json = JSON.stringify(next);
    if (json === last) return;
    const urgent = next.run.status !== lastStatus;
    last = json;
    lastStatus = next.run.status;
    throttle.push(next, { urgent });
  };
  update();
  const offUi = useUi.subscribe(update);
  const offRun = useRun.subscribe(update);
  return () => {
    offUi();
    offRun();
    throttle.cancel();
  };
}
