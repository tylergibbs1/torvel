import type { StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import { desktopDocument } from "../data/desktop.ts";
import { type OpenedProject, type OpenTarget, source } from "../data/source.ts";
import type { ModelState } from "../state/model-store.ts";
import {
  confirmLeave,
  type DocumentState,
  type LeaveGuardDeps,
  type UnsavedChoice,
} from "./document-status.ts";
import { saveProject } from "./save.ts";
import { documentState, markLeaving } from "./unsaved-guard.ts";

export interface SwitchDeps extends LeaveGuardDeps {
  open(target: OpenTarget): Promise<OpenedProject>;
  /** A newer crash-recovery copy of the folder exists: true opens it instead of the saved one. */
  askRecover(savedAt: string): Promise<boolean>;
  /** Starts the workspace afresh on the project now open; nothing of the old one carries over. */
  reload(): void;
}

/**
 * Replaces the open project with `target`, through the same unsaved-changes rule as closing the
 * window (`confirmLeave`). Resolves false when the user cancelled or the save failed.
 */
export async function switchProject(deps: SwitchDeps, target: OpenTarget): Promise<boolean> {
  if (!(await confirmLeave(deps))) return false;
  const opened = await deps.open(target);
  if (target.kind === "folder" && opened.recoveryAvailable !== null) {
    if (await deps.askRecover(opened.recoveryAvailable.savedAt)) {
      await deps.open({ ...target, recover: true });
    }
  }
  deps.reload();
  return true;
}

/** A question the browser build asks in its own dialog (the desktop app asks natively). */
export type InAppQuestion =
  | { readonly kind: "unsaved"; readonly state: DocumentState }
  | { readonly kind: "recover"; readonly name: string; readonly savedAt: string };

interface Asking {
  readonly question: InAppQuestion | null;
  readonly answer: ((choice: UnsavedChoice | "recover" | "saved") => void) | null;
}

/** The in-app question now showing, if any; `ProjectPrompts` renders it. */
export const inAppQuestion = createStore<Asking>()(() => ({ question: null, answer: null }));

function askInApp<T extends UnsavedChoice | "recover" | "saved">(
  question: InAppQuestion,
): Promise<T> {
  return new Promise((resolve) => {
    inAppQuestion.setState({
      question,
      answer: (choice) => {
        inAppQuestion.setState({ question: null, answer: null });
        resolve(choice as T);
      },
    });
  });
}

/** Resolves once no save is in flight, with the state it left (unsaved if edits came meanwhile). */
export function settled(store: StoreApi<ModelState>): Promise<DocumentState> {
  return new Promise((resolve) => {
    const check = () => {
      if (store.getState().save.kind === "saving") return;
      off();
      resolve(documentState(store));
    };
    const off = store.subscribe(check);
    check();
  });
}

/** The real wiring: the editor's stores, the source, and the native or in-app prompts. */
export function openProject(store: StoreApi<ModelState>, target: OpenTarget): Promise<boolean> {
  const projects = source.projects;
  if (projects === null) return Promise.resolve(false);
  const desktop = desktopDocument();
  return switchProject(
    {
      state: () => documentState(store),
      settled: () => settled(store),
      ask: (state) =>
        desktop
          ? desktop.askUnsaved(state, "switch")
          : askInApp<UnsavedChoice>({ kind: "unsaved", state }),
      save: () => saveProject(store),
      discard: () =>
        source.keepRecoveryCopy(store.getState().history.present).catch((err: unknown) => {
          console.error("Could not keep a recovery copy:", err);
        }),
      open: (t) => projects.open(t),
      askRecover: async (savedAt) => {
        const name = target.kind === "folder" ? target.path : "";
        return desktop
          ? desktop.askRecover(name, savedAt)
          : (await askInApp<"recover" | "saved">({ kind: "recover", name, savedAt })) === "recover";
      },
      reload: () => {
        markLeaving();
        window.location.reload();
      },
    },
    target,
  );
}
