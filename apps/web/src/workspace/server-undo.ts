import type { useToast } from "@torvel/ui";
import type { StoreApi } from "zustand";
import type { ModelDocument } from "../data/types.ts";
import type { ModelState } from "../state/model-store.ts";

/**
 * Some edits live on the server, not in the model document (dynamics, viewer parameters), yet
 * share its undo stack. Each one leaves a marker step in the model history; the marker remembers
 * the server transaction that undoing it reverts. Undo and redo are both a revert: undo reverts
 * the edit, redo reverts that revert, and the marker then remembers the newer transaction.
 */
interface ServerStep {
  revision: number;
  /** Reverts a transaction; the revision the revert made, or null when offline. */
  readonly revert: (revision: number) => Promise<number | null>;
  /** The toast title when that fails. */
  readonly failed: () => string;
}

const steps = new WeakMap<ModelDocument, ServerStep>();

export function recordServerStep(
  store: StoreApi<ModelState>,
  label: string,
  revision: number,
  how: Omit<ServerStep, "revision">,
): void {
  steps.set(store.getState().markServerStep(label), { revision, ...how });
}

type Toast = ReturnType<typeof useToast>;

async function revertStep(step: ServerStep, toast: Toast): Promise<boolean> {
  try {
    const made = await step.revert(step.revision);
    if (made === null) return false;
    step.revision = made;
    return true;
  } catch (e) {
    toast({ title: step.failed(), description: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/** Mod+Z: undoes the newest step, whether a model edit or a server edit. */
export async function undoStep(store: StoreApi<ModelState>, toast: Toast): Promise<void> {
  const step = steps.get(store.getState().history.present);
  if (step !== undefined && !(await revertStep(step, toast))) return;
  store.getState().undo();
}

/** Shift+Mod+Z: redoes the next step, whether a model edit or a server edit. */
export async function redoStep(store: StoreApi<ModelState>, toast: Toast): Promise<void> {
  const next = store.getState().history.future[0];
  const step = next === undefined ? undefined : steps.get(next.state);
  if (step !== undefined && !(await revertStep(step, toast))) return;
  store.getState().redo();
}
