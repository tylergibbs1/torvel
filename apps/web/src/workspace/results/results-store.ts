import { useSyncExternalStore } from "react";
import { source } from "../../data/source.ts";
import type { ExperimentResults } from "../../data/types.ts";

let latest: ExperimentResults | null = null;
const listeners = new Set<() => void>();
source.subscribeResults((r) => {
  latest = r;
  for (const l of listeners) l();
});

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
