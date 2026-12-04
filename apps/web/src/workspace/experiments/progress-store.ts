import { useSyncExternalStore } from "react";
import { source } from "../../data/source.ts";
import type { ExperimentProgress } from "../../data/types.ts";

let progress: ExperimentProgress = { status: "idle" };
const listeners = new Set<() => void>();
source.subscribeExperiment((p) => {
  progress = p;
  for (const l of listeners) l();
});

/** The experiment job as the source last reported it; shared by Compare scenarios, Results and the dock. */
export function useExperimentProgress(): ExperimentProgress {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => progress,
  );
}
