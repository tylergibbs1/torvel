import { t } from "../locales/t.ts";

/**
 * Whether leaving the open project would lose work. Plain data with no DOM or React, so the
 * desktop main process can import the type it parses the renderer's report into.
 *
 * - clean: the editor shows the document as last saved.
 * - saving: a save is in flight. A leave waits for it, then looks again: edits made during the
 *   save are not in it, so they leave the project unsaved.
 * - unsaved: edits nothing has written yet (a bundled sample counts once edited).
 */
export type DocumentStatus = "clean" | "saving" | "unsaved";

export const DOCUMENT_STATUSES = [
  "clean",
  "saving",
  "unsaved",
] as const satisfies readonly DocumentStatus[];

/** What the desktop shell needs to guard a close: the status, and what to name in its prompt. */
export interface DocumentState {
  readonly status: DocumentStatus;
  readonly name: string;
  /** False for a bundled sample or a new project: Save must pick a folder, and no recovery copy is kept. */
  readonly hasFolder: boolean;
}

/** What the desktop shell asks of the window when the user closes it with unsaved work. */
export type CloseAction = "save" | "discard";

/** Documents compare by identity: the model store replaces the document on every edit. */
export function documentStatus(d: {
  readonly present: unknown;
  readonly saved: unknown;
  readonly saving: boolean;
}): DocumentStatus {
  if (d.saving) return "saving";
  return d.present === d.saved ? "clean" : "unsaved";
}

/** Only unsaved work is worth a prompt: never when clean, never while its own save is in flight. */
export const promptsOnLeave = (status: DocumentStatus): boolean => status === "unsaved";

export const UNSAVED_CHOICES = ["save", "discard", "cancel"] as const;
/** The answer to "Save the changes first?": Save, Don't save, or Cancel. */
export type UnsavedChoice = (typeof UNSAVED_CHOICES)[number];
/** Why the project is being left: the window closes, or another project replaces it. */
export type LeaveReason = "close" | "switch";

/** What leaving the project needs: its state, the user's answer, and the two ways out. */
export interface LeaveGuardDeps {
  state(): DocumentState;
  /** The next state once no save is in flight (a save that failed comes back unsaved). */
  settled(): Promise<DocumentState>;
  ask(state: DocumentState): Promise<UnsavedChoice>;
  /** Saves (picking a folder when there is none); true once the project is written. */
  save(): Promise<boolean>;
  /** Leaves the edits with the server, whose autosave keeps a recovery copy. */
  discard(): Promise<void>;
}

/**
 * Whether the project may be left (window closed, another project opened). Clean goes at once; a
 * save in flight is waited for, not asked about; unsaved work asks Save / Don't save / Cancel,
 * and Save goes ahead only once the project is written. One rule for the desktop shell and the
 * renderer, so closing and switching can never disagree.
 */
export async function confirmLeave(deps: LeaveGuardDeps): Promise<boolean> {
  let state = deps.state();
  if (state.status === "saving") state = await deps.settled();
  if (state.status === "clean") return true;
  const choice = await deps.ask(state);
  if (choice === "cancel") return false;
  if (choice === "save") return deps.save();
  await deps.discard();
  return true;
}

/** The prompt's words, the same in the native dialog and the browser's in-app one. */
export function unsavedPromptText(state: DocumentState, reason: LeaveReason) {
  return {
    message: t(reason === "close" ? "unsaved.message" : "unsaved.messageSwitch", {
      name: state.name,
    }),
    detail: t(state.hasFolder ? "unsaved.detailRecovery" : "unsaved.detailLost"),
    /** In UNSAVED_CHOICES order: Save is first and the default, Cancel last and on Escape. */
    buttons: [
      t(state.hasFolder ? "unsaved.save" : "unsaved.saveAs"),
      t("unsaved.discard"),
      t("unsaved.cancel"),
    ] as const,
  };
}

/** Opening a folder whose crash-recovery copy is newer than its save. Buttons: recover, saved. */
export function recoverPromptText(name: string, savedAt: string) {
  const at = new Date(savedAt);
  return {
    message: t("recover.message", { name }),
    detail: t("recover.detail", {
      time: Number.isNaN(at.getTime()) ? savedAt : at.toLocaleString(),
    }),
    buttons: [t("recover.open"), t("recover.saved")] as const,
  };
}
