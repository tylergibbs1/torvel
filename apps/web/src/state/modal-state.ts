/**
 * The workspace's modal dialogs: at most one is open. As four booleans, two could be open at once
 * and only the palette blocked canvas keys; here "a dialog is open" is one question
 * (`modalOpen`), and opening one replaces the other.
 */
export type Modal =
  | { readonly kind: "none" }
  | { readonly kind: "command" }
  | { readonly kind: "shortcuts" }
  | { readonly kind: "settings" }
  | { readonly kind: "agent" }
  /** The table editor on one model table; `importing` opens it on the import step. */
  | { readonly kind: "table"; readonly table: string; readonly importing: boolean };

export type ModalKind = Exclude<Modal["kind"], "none">;

export type ModalEvent =
  | { readonly type: "open"; readonly kind: Exclude<ModalKind, "table"> }
  | { readonly type: "open-table"; readonly table: string; readonly importing: boolean }
  /** A dialog asks to close; a close from a dialog that is no longer open changes nothing. */
  | { readonly type: "close"; readonly kind: ModalKind }
  | { readonly type: "close-any" };

export const NO_MODAL: Modal = { kind: "none" };

export function nextModal(modal: Modal, event: ModalEvent): Modal {
  switch (event.type) {
    case "open":
      return modal.kind === event.kind ? modal : { kind: event.kind };
    case "open-table":
      return { kind: "table", table: event.table, importing: event.importing };
    case "close":
      return modal.kind === event.kind ? NO_MODAL : modal;
    case "close-any":
      return modal.kind === "none" ? modal : NO_MODAL;
  }
}

/** True while any dialog is open: canvas shortcuts stay out of it. */
export const modalOpen = (modal: Modal): boolean => modal.kind !== "none";
