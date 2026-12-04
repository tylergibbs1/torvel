import { useEffect } from "react";
import type { StoreApi } from "zustand";
import { desktopDocument } from "../data/desktop.ts";
import { source } from "../data/source.ts";
import type { ModelState } from "../state/model-store.ts";
import { useModelStore } from "../state/model-store.ts";
import { type DocumentState, documentStatus, promptsOnLeave } from "./document-status.ts";
import { saveProject } from "./save.ts";

/** Set once the user has agreed to leave (another project opens): the page may unload freely. */
let leaving = false;
export const markLeaving = () => {
  leaving = true;
};

export function documentState(store: StoreApi<ModelState>): DocumentState {
  const m = store.getState();
  return {
    status: documentStatus({
      present: m.history.present,
      saved: m.save.saved,
      saving: m.save.kind === "saving",
    }),
    name: m.project.name,
    hasFolder: source.location() !== null,
  };
}

/**
 * Guards leaving the project with unsaved work. The desktop shell asks Save / Don't save / Cancel
 * from what this reports, and calls back to save or to keep a recovery copy; a plain browser gets
 * the browser's own leave-page prompt. Never asks when clean or while the save in flight lands.
 */
export function useUnsavedGuard(): void {
  const store = useModelStore();
  useEffect(() => {
    const desktop = desktopDocument();
    let last = "";
    const report = () => {
      const state = documentState(store);
      const json = JSON.stringify(state);
      if (json === last) return;
      last = json;
      desktop?.setState(state);
    };
    report();
    const offModel = store.subscribe(report);
    const offAction =
      desktop?.onCloseAction(async (action) => {
        if (action === "save") return saveProject(store);
        await source.keepRecoveryCopy(store.getState().history.present).catch((err: unknown) => {
          console.error("Could not keep a recovery copy:", err);
        });
        return true;
      }) ?? null;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!leaving && desktop === null && promptsOnLeave(documentState(store).status))
        e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      offModel();
      offAction?.();
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [store]);
}
