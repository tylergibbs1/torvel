import type { StoreApi } from "zustand";
import { create } from "zustand";
import type { Collaboration, RemoteChange, WorkspaceSource } from "../data/source.ts";
import type { ModelState } from "./model-store.ts";

export interface CollabState {
  /** Changes by others waiting while the editor has unsaved edits; null when in step. */
  readonly conflict: readonly RemoteChange[] | null;
  readonly busy: boolean;
}

export const useCollab = create<CollabState>(() => ({ conflict: null, busy: false }));

/** Whether `document` holds edits the server has not seen; an unmappable document counts as edited. */
function edited(collab: Collaboration, store: StoreApi<ModelState>): boolean {
  try {
    return collab.hasLocalEdits(store.getState().history.present);
  } catch {
    return true;
  }
}

/**
 * Keeps the editor in step with the shared model: changes by others appear at
 * once when the editor has no unsaved edits; otherwise they wait in a conflict
 * the user resolves with `keepMine` or `takeTheirs`.
 */
export function wireCollaboration(
  source: WorkspaceSource,
  store: StoreApi<ModelState>,
): () => void {
  let queue: Promise<unknown> = Promise.resolve();
  return source.subscribeRevision((change) => {
    const collab = source.collaboration;
    if (collab === null || change.own) return;
    queue = queue
      .then(async () => {
        if (!edited(collab, store)) {
          const before = store.getState().history.present;
          const theirs = await collab.takeTheirs();
          if (store.getState().history.present === before) {
            store.getState().adopt(theirs.project, theirs.document);
            useCollab.setState({ conflict: null });
            return;
          }
        }
        const remote = await collab.remote();
        useCollab.setState({ conflict: remote.changes.length > 0 ? remote.changes : null });
      })
      .catch((err: unknown) =>
        console.error("Could not follow a change to the shared model:", err),
      );
  });
}

async function resolve(
  source: WorkspaceSource,
  store: StoreApi<ModelState>,
  how: (collab: Collaboration) => ReturnType<Collaboration["takeTheirs"]>,
): Promise<void> {
  const collab = source.collaboration;
  if (collab === null) return;
  useCollab.setState({ busy: true });
  try {
    const model = await how(collab);
    store.getState().adopt(model.project, model.document);
    useCollab.setState({ conflict: null });
  } finally {
    useCollab.setState({ busy: false });
  }
}

/** Re-applies the editor's edits on top of the others' changes; on the same field, mine win. */
export const keepMine = (source: WorkspaceSource, store: StoreApi<ModelState>) =>
  resolve(source, store, (c) => c.keepMine(store.getState().history.present));

/** Drops the editor's unsynced edits and shows the shared model. */
export const takeTheirs = (source: WorkspaceSource, store: StoreApi<ModelState>) =>
  resolve(source, store, (c) => c.takeTheirs());
