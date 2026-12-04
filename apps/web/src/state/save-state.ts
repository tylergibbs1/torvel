import type { ModelDocument } from "../data/types.ts";

/**
 * What is on disk and what is being written. `saved` is the document the last finished save
 * wrote (null when the folder holds something else: a recovery copy, or no folder yet), never
 * whatever the editor shows when the save returns: edits made during a save stay unsaved.
 */
export type SaveState =
  | { readonly kind: "idle"; readonly saved: ModelDocument | null }
  | {
      readonly kind: "saving";
      readonly saved: ModelDocument | null;
      /** The newest save in flight; only its answer ends the save. */
      readonly writing: ModelDocument;
    };

export type SaveEvent =
  | { readonly type: "start"; readonly document: ModelDocument }
  | { readonly type: "done"; readonly document: ModelDocument }
  | { readonly type: "failed"; readonly document: ModelDocument };

export function nextSave(state: SaveState, event: SaveEvent): SaveState {
  switch (event.type) {
    case "start":
      return { kind: "saving", saved: state.saved, writing: event.document };
    case "done":
      if (state.kind === "idle") return state;
      return state.writing === event.document
        ? { kind: "idle", saved: event.document }
        : { ...state, saved: event.document };
    case "failed":
      if (state.kind === "idle" || state.writing !== event.document) return state;
      return { kind: "idle", saved: state.saved };
  }
}
