import { create, type StoreApi } from "zustand";
import type {
  DynamicsAccess,
  DynamicsOpInput,
  DynamicsState,
  HybridRunView,
} from "../../data/dynamics.ts";
import { source } from "../../data/source.ts";
import { t } from "../../locales/t.ts";
import type { ModelState } from "../../state/model-store.ts";
import { recordServerStep } from "../server-undo.ts";
import { useAgentPlayback } from "./agent-playback.ts";

/** What the Dynamics tab shows: the stock-and-flow diagram, the statecharts or the plots. */
export type DynamicsPane = "stockFlow" | "statechart" | "plots";

/** Where the document stands: no server (offline), loading, loaded, or failed with a message. */
export type DynamicsLoad =
  | { readonly kind: "offline" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly state: DynamicsState }
  | { readonly kind: "failed"; readonly message: string };

export type DynamicsRun =
  | { readonly kind: "idle" }
  | { readonly kind: "running" }
  | { readonly kind: "done"; readonly view: HybridRunView }
  | { readonly kind: "failed"; readonly message: string };

interface DynamicsStore {
  readonly load: DynamicsLoad;
  readonly pane: DynamicsPane;
  /** The selected diagram element: a node or edge id from graph.ts, or null. */
  readonly selected: string | null;
  /** The agent type the statechart shows; null means the first. */
  readonly agentType: string | null;
  readonly run: DynamicsRun;
  setPane(pane: DynamicsPane): void;
  select(id: string | null): void;
  showAgentType(name: string): void;
}

export const useDynamics = create<DynamicsStore>()((set) => ({
  load: source.dynamics === null ? { kind: "offline" } : { kind: "loading" },
  pane: "stockFlow",
  selected: null,
  agentType: null,
  run: { kind: "idle" },
  setPane: (pane) => set({ pane, selected: null }),
  select: (selected) => set({ selected }),
  showAgentType: (agentType) => set({ agentType, selected: null }),
}));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Reads the document again: on first show and after every revision, whoever made it. */
async function reloadDynamics(access: DynamicsAccess | null = source.dynamics) {
  if (access === null) return;
  try {
    const state = await access.get();
    useDynamics.setState({ load: { kind: "ready", state } });
  } catch (e) {
    useDynamics.setState({ load: { kind: "failed", message: message(e) } });
  }
}

let wired = false;
/** Follows the server's revisions while the tab is mounted once; later mounts reuse it. */
export function followDynamics(): void {
  if (wired || source.dynamics === null) return;
  wired = true;
  source.subscribeRevision(() => void reloadDynamics());
  void reloadDynamics();
}

/**
 * Sends one gesture's ops as one dynamics.apply. Throws the server's refusal so the caller can
 * say what went wrong; the reload after the revision event shows the result.
 */
export async function applyDynamics(ops: readonly DynamicsOpInput[]): Promise<number | null> {
  const access = source.dynamics;
  if (access === null || ops.length === 0) return null;
  const { revision } = await access.apply(ops);
  await reloadDynamics(access);
  return revision;
}

/** Reverts one dynamics transaction and shows the result; the revision the revert made. */
async function revertDynamics(revision: number): Promise<number | null> {
  const access = source.dynamics;
  if (access === null) return null;
  const made = await access.revert(revision);
  await reloadDynamics(access);
  return made;
}

/** Puts a dynamics transaction on the model's undo stack. */
export function recordDynamicsStep(store: StoreApi<ModelState>, revision: number): void {
  recordServerStep(store, t("dynamics.undoStep"), revision, {
    revert: revertDynamics,
    failed: () => t("dynamics.undoFailed"),
  });
}

export async function runDynamics(): Promise<void> {
  const access = source.dynamics;
  if (access === null) return;
  useDynamics.setState({ run: { kind: "running" }, pane: "plots" });
  try {
    const view = await access.run();
    useDynamics.setState({ run: { kind: "done", view } });
    const abm = view.first.abm;
    const load = useDynamics.getState().load;
    const units = load.kind === "ready" ? load.state.document.model.abm?.time.units : undefined;
    if (abm?.track !== undefined && units !== undefined)
      useAgentPlayback.getState().load(abm.track, abm.times.at(-1) ?? 0, units);
  } catch (e) {
    useDynamics.setState({ run: { kind: "failed", message: message(e) } });
  }
}
