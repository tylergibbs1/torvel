import type { StoreApi } from "zustand";
import { create } from "zustand";
import type { Collaboration, RemoteModel, WorkspaceSource } from "../data/source.ts";
import { type Follow, type FollowEvent, IN_STEP, nextFollow } from "./follow-state.ts";
import type { ModelState } from "./model-store.ts";

export const useCollab = create<{ readonly follow: Follow }>(() => ({ follow: IN_STEP }));

const dispatch = (event: FollowEvent) =>
  useCollab.setState((s) => ({ follow: nextFollow(s.follow, event) }));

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
        dispatch({ type: "follow" });
        if (!edited(collab, store)) {
          const before = store.getState().history.present;
          const { model, commit } = await collab.follow();
          // Base and editor move together, or neither does: an edit made during the fetch
          // keeps the old base, so syncing it later can never undo the other actor's change.
          if (
            store.getState().history.present === before &&
            useCollab.getState().follow.kind !== "resolving"
          ) {
            commit();
            store.getState().adopt(model.project, model.document);
            dispatch({ type: "adopted" });
            return;
          }
        }
        const remote = await collab.remote();
        dispatch({ type: "diverged", changes: remote.changes });
      })
      .catch((err: unknown) =>
        console.error("Could not follow a change to the shared model:", err),
      );
  });
}

async function resolve(
  source: WorkspaceSource,
  store: StoreApi<ModelState>,
  how: (collab: Collaboration) => Promise<RemoteModel>,
): Promise<void> {
  const collab = source.collaboration;
  if (collab === null) return;
  dispatch({ type: "resolve" });
  try {
    const model = await how(collab);
    store.getState().adopt(model.project, model.document);
    dispatch({ type: "resolved" });
  } catch (err) {
    dispatch({ type: "resolveFailed" });
    throw err;
  }
}

/** Re-applies the editor's edits on top of the others' changes; on the same field, mine win. */
export const keepMine = (source: WorkspaceSource, store: StoreApi<ModelState>) =>
  resolve(source, store, (c) => c.keepMine(store.getState().history.present));

/** Drops the editor's unsynced edits and shows the shared model. */
export const takeTheirs = (source: WorkspaceSource, store: StoreApi<ModelState>) =>
  resolve(source, store, (c) => c.takeTheirs());
