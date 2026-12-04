import type { useToast } from "@torvel/ui";
import type { StoreApi } from "zustand";
import type { ModelDocument } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import type { ModelState } from "../../state/model-store.ts";
import { revertDynamics } from "./store.ts";

/**
 * Dynamics edits live on the server, not in the model document, yet share its undo stack.
 * Each one leaves a marker step in the model history; the marker remembers the server
 * transaction that undoing it reverts. Undo and redo are both a revert: undo reverts the
 * edit, redo reverts that revert, and the marker then remembers the newer transaction.
 */
const steps = new WeakMap<ModelDocument, { revision: number }>();

export function recordDynamicsStep(store: StoreApi<ModelState>, revision: number): void {
  steps.set(store.getState().markServerStep(t("dynamics.undoStep")), { revision });
}

type Toast = ReturnType<typeof useToast>;

async function revertStep(step: { revision: number }, toast: Toast): Promise<boolean> {
  try {
    const made = await revertDynamics(step.revision);
    if (made === null) return false;
    step.revision = made;
    return true;
  } catch (e) {
    toast({
      title: t("dynamics.undoFailed"),
      description: e instanceof Error ? e.message : String(e),
    });
    return false;
  }
}

/** Mod+Z: undoes the newest step, whether a model edit or a dynamics edit. */
export async function undoStep(store: StoreApi<ModelState>, toast: Toast): Promise<void> {
  const step = steps.get(store.getState().history.present);
  if (step !== undefined && !(await revertStep(step, toast))) return;
  store.getState().undo();
}

/** Shift+Mod+Z: redoes the next step, whether a model edit or a dynamics edit. */
export async function redoStep(store: StoreApi<ModelState>, toast: Toast): Promise<void> {
  const next = store.getState().history.future[0];
  const step = next === undefined ? undefined : steps.get(next.state);
  if (step !== undefined && !(await revertStep(step, toast))) return;
  store.getState().redo();
}
