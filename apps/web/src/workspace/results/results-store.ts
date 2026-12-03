import { useSyncExternalStore } from "react";
import { source } from "../../data/source.ts";
import type { ExperimentResults } from "../../data/types.ts";

let latest: ExperimentResults | null = null;
const listeners = new Set<() => void>();
source.subscribeResults((r) => {
  latest = r;
  for (const l of listeners) l();
});

/** The latest results now, and a subscription to new ones, for imperative readers. */
export const latestExperimentResults = (): ExperimentResults | null => latest;
export function subscribeExperimentResults(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Results of the latest finished experiment; null until one has run in this session. */
export function useExperimentResults(): ExperimentResults | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => latest,
  );
}
