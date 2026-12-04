import type { ViewerParameterState, ViewerState } from "@torvel/contracts";
import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { source } from "../../data/source.ts";
import type { RunPhaseKind } from "../../state/run-phase.ts";
import { useUi } from "../../state/ui-store.ts";

/** What the panel knows of the open scenario's viewer parameters. */
export type ViewerLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly state: ViewerState };

const LOADING: ViewerLoad = { kind: "loading" };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The viewer's state for one scenario at a time (the toolbar's), and whether Export is open. */
export const viewerStore = createStore<{
  readonly scenario: string | null;
  readonly load: ViewerLoad;
  readonly exporting: boolean;
}>()(() => ({ scenario: null, load: LOADING, exporting: false }));

async function track(scenario: string, call: () => Promise<ViewerState>): Promise<void> {
  try {
    const state = await call();
    if (viewerStore.getState().scenario === scenario)
      viewerStore.setState({ load: { kind: "ready", state } });
  } catch (err) {
    if (viewerStore.getState().scenario === scenario)
      viewerStore.setState({ load: { kind: "failed", message: message(err) } });
  }
}

function loadViewer(scenario: string): Promise<void> {
  const viewer = source.viewer;
  if (viewer === null) return Promise.resolve();
  // A re-read of the shown scenario keeps its rows while it runs; another scenario starts blank.
  if (viewerStore.getState().scenario !== scenario)
    viewerStore.setState({ scenario, load: LOADING });
  return track(scenario, () => viewer.parameters(scenario));
}

/**
 * Sets one value (null: back to saved). Resolves to the server's reason when it refuses, which
 * leaves the shown values as they were.
 */
export async function setViewerValue(
  scenario: string,
  id: string,
  value: number | null,
): Promise<string | null> {
  const viewer = source.viewer;
  if (viewer === null) return null;
  try {
    const state = await viewer.set(scenario, { [id]: value });
    if (viewerStore.getState().scenario === scenario)
      viewerStore.setState({ load: { kind: "ready", state } });
    return null;
  } catch (err) {
    return message(err);
  }
}

export async function resetViewer(scenario: string): Promise<void> {
  await source.viewer?.reset(scenario);
  await loadViewer(scenario);
}

/**
 * The open scenario's viewer parameters, read again when the scenario changes and when a run
 * starts or ends (what it started with is part of the state).
 */
export function useViewer(scenario: string, phase: RunPhaseKind): ViewerLoad {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a run starting or ending changes what the server reports (lastRun).
  useEffect(() => {
    void loadViewer(scenario);
  }, [scenario, phase]);
  return useStore(viewerStore, (s) => (s.scenario === scenario ? s.load : LOADING));
}

/**
 * The open scenario's what-if parameter for one object field (its model name), when the panel
 * has read them; null otherwise. The field's own row then points at the what-if row.
 */
export function useWhatIf(objectId: string, field: string): ViewerParameterState | null {
  const scenario = useUi((s) => s.scenario);
  return useStore(viewerStore, (s) =>
    s.scenario === scenario && s.load.kind === "ready"
      ? (s.load.state.parameters.find(
          (p) => p.objectId === objectId && p.path.length === 1 && p.path[0] === field,
        ) ?? null)
      : null,
  );
}
