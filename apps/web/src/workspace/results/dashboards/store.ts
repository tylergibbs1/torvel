import type { DashboardInput, DatasetInput } from "@torvel/contracts";
import { useEffect } from "react";
import { type StoreApi, useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type {
  AnalysisAccess,
  AnalysisProject,
  RunAnalysis,
  RunEntry,
} from "../../../data/analysis.ts";
import { source } from "../../../data/source.ts";
import { t } from "../../../locales/t.ts";
import type { ModelState } from "../../../state/model-store.ts";
import { recordServerStep } from "../../server-undo.ts";
import { LIVE_RUN } from "./live.ts";

/** A read from the server: under way, failed with the server's reason, or here. */
export type Load<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly value: T };

export interface DashboardsState {
  readonly project: Load<AnalysisProject>;
  readonly runs: Load<readonly RunEntry[]>;
  /** The run the tiles draw; null until the runs are read, or when there are none. */
  readonly runId: string | null;
  /** That run's recordings; null while no run is chosen. */
  readonly run: Load<RunAnalysis> | null;
  /** The dashboard shown; null to show the first. */
  readonly dashboardId: string | null;
  /**
   * Which run the tiles draw: the run under way while there is one (`auto`, until the user
   * picks), the run under way (`live`), or the stored run `runId` (`stored`).
   */
  readonly view: "auto" | "live" | "stored";
  /** A batch run started here is under way. */
  readonly running: boolean;
  readonly runFailed: string | null;
}

const LOADING = { kind: "loading" } as const;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const dashboardsStore = createStore<DashboardsState>()(() => ({
  project: LOADING,
  runs: LOADING,
  runId: null,
  run: null,
  dashboardId: null,
  view: "auto",
  running: false,
  runFailed: null,
}));

async function loadProject(access: AnalysisAccess): Promise<void> {
  try {
    dashboardsStore.setState({ project: { kind: "ready", value: await access.project() } });
  } catch (err) {
    dashboardsStore.setState({ project: { kind: "failed", message: message(err) } });
  }
}

async function loadRun(access: AnalysisAccess, runId: string): Promise<void> {
  dashboardsStore.setState({ runId, run: LOADING });
  try {
    const run = await access.run(runId);
    // A slower read of a run picked earlier never replaces the one picked since.
    if (dashboardsStore.getState().runId === runId)
      dashboardsStore.setState({ run: { kind: "ready", value: run } });
  } catch (err) {
    if (dashboardsStore.getState().runId === runId)
      dashboardsStore.setState({ run: { kind: "failed", message: message(err) } });
  }
}

/** Reads the runs; keeps the chosen one while it exists, else picks the newest. */
async function loadRuns(access: AnalysisAccess, prefer?: string): Promise<void> {
  try {
    const runs = await access.runs();
    dashboardsStore.setState({ runs: { kind: "ready", value: runs } });
    const current = prefer ?? dashboardsStore.getState().runId;
    const pick = runs.find((r) => r.runId === current)?.runId ?? runs[0]?.runId ?? null;
    if (pick === null) dashboardsStore.setState({ runId: null, run: null });
    else if (pick !== dashboardsStore.getState().runId || dashboardsStore.getState().run === null)
      await loadRun(access, pick);
  } catch (err) {
    dashboardsStore.setState({ runs: { kind: "failed", message: message(err) } });
  }
}

export async function reloadDashboards(): Promise<void> {
  const access = source.analysis;
  if (access === null) return;
  await Promise.all([loadProject(access), loadRuns(access)]);
}

/**
 * Keeps the dashboards and runs current while Results is open: read once, then the project again
 * on every model revision (an edit, an undo, an agent's change) and the runs with it.
 */
export function useFollowDashboards(): void {
  useEffect(() => {
    if (source.analysis === null) return;
    void reloadDashboards();
    return source.subscribeRevision(() => void reloadDashboards());
  }, []);
}

export const useDashboards = <T>(pick: (s: DashboardsState) => T): T =>
  useStore(dashboardsStore, pick);

/** Draws a stored run, or the run under way for `LIVE_RUN`. */
export function chooseRun(runId: string): void {
  if (runId === LIVE_RUN) {
    dashboardsStore.setState({ view: "live" });
    return;
  }
  dashboardsStore.setState({ view: "stored" });
  const access = source.analysis;
  if (access !== null) void loadRun(access, runId);
}

export const chooseDashboard = (dashboardId: string): void =>
  dashboardsStore.setState({ dashboardId });

/** Starts a batch run of the model as it stands and shows it when it is stored. */
export async function runForDashboards(): Promise<void> {
  const access = source.analysis;
  if (access === null || dashboardsStore.getState().running) return;
  dashboardsStore.setState({ running: true, runFailed: null });
  try {
    const runId = await access.runBatch();
    dashboardsStore.setState({ view: "stored" });
    await loadRuns(access, runId);
  } catch (err) {
    dashboardsStore.setState({ runFailed: message(err) });
  } finally {
    dashboardsStore.setState({ running: false });
  }
}

/** Runs one server edit as an undoable step; resolves to the server's reason when it refuses. */
async function change(
  store: StoreApi<ModelState>,
  label: string,
  call: (access: AnalysisAccess) => Promise<number>,
): Promise<string | null> {
  const access = source.analysis;
  if (access === null) return null;
  try {
    const revision = await call(access);
    recordServerStep(store, label, revision, {
      revert: async (r) => {
        const made = await access.revert(r);
        await loadProject(access);
        return made;
      },
      failed: () => t("dashboards.undoFailed"),
    });
    await loadProject(access);
    return null;
  } catch (err) {
    return message(err);
  }
}

export function saveDashboard(
  store: StoreApi<ModelState>,
  dashboard: DashboardInput,
  label: string,
): Promise<string | null> {
  return change(store, label, (a) => a.setDashboard(dashboard));
}

export async function removeDashboard(
  store: StoreApi<ModelState>,
  id: string,
  name: string,
): Promise<string | null> {
  const refused = await change(store, t("dashboards.step.remove", { name }), (a) =>
    a.removeDashboard(id),
  );
  if (refused === null) dashboardsStore.setState({ dashboardId: null });
  return refused;
}

export function addDataset(
  store: StoreApi<ModelState>,
  dataset: DatasetInput,
): Promise<string | null> {
  return change(store, t("dashboards.step.dataset", { name: dataset.name }), (a) =>
    a.setDataset(dataset),
  );
}
