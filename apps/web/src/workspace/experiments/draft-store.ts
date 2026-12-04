import { useSyncExternalStore } from "react";
import type { ExperimentDefinition } from "../../data/types.ts";

/**
 * The experiment settings being edited, kept outside the view so leaving the tab never discards
 * them. A draft belongs to the definition it was edited from: a new starting definition (another
 * project) starts clean.
 */
let draft: { readonly from: ExperimentDefinition; readonly def: ExperimentDefinition } | null =
  null;
const listeners = new Set<() => void>();

/** The edited settings for `initial`, or `initial` itself when nothing was edited. */
export const draftFor = (initial: ExperimentDefinition): ExperimentDefinition =>
  draft !== null && draft.from === initial ? draft.def : initial;

export function saveDraft(initial: ExperimentDefinition, def: ExperimentDefinition): void {
  draft = { from: initial, def };
  for (const l of listeners) l();
}

/** The settings as edited, and a setter that keeps them for the rest of the session. */
export function useExperimentDraft(
  initial: ExperimentDefinition,
): [ExperimentDefinition, (def: ExperimentDefinition) => void] {
  const def = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => draftFor(initial),
  );
  return [def, (next) => saveDraft(initial, next)];
}
