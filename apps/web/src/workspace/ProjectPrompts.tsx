import { Button, Dialog, Input } from "@torvel/ui";
import { type FormEvent, useId, useState } from "react";
import { useStore } from "zustand";
import { t } from "../locales/t.ts";
import { useModelStore } from "../state/model-store.ts";
import { recoverPromptText, UNSAVED_CHOICES, unsavedPromptText } from "./document-status.ts";
import { openFolder, pathDialog } from "./project-actions.ts";
import { inAppQuestion } from "./project-switch.ts";
import { saveProject } from "./save.ts";

/**
 * The browser build's own prompts for switching projects (the desktop app asks natively): Save /
 * Don't save / Cancel, open a recovery copy, and the folder path for Open and Save As.
 */
export function ProjectPrompts() {
  return (
    <>
      <QuestionDialog />
      <PathDialog />
    </>
  );
}

function QuestionDialog() {
  const { question, answer } = useStore(inAppQuestion);
  if (question === null || answer === null) return null;
  if (question.kind === "unsaved") {
    const text = unsavedPromptText(question.state, "switch");
    const [save, discard, cancel] = text.buttons;
    return (
      <Dialog
        open
        onOpenChange={(open) => !open && answer("cancel")}
        title={text.message}
        description={text.detail}
        className="sm:max-w-110"
        footer={
          <>
            <Button size="md" variant="ghost" className="me-auto" onClick={() => answer("discard")}>
              {discard}
            </Button>
            <Button size="md" onClick={() => answer("cancel")}>
              {cancel}
            </Button>
            <Button size="md" variant="primary" onClick={() => answer(UNSAVED_CHOICES[0])}>
              {save}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    );
  }
  const text = recoverPromptText(question.name, question.savedAt);
  const [recover, saved] = text.buttons;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && answer("saved")}
      title={text.message}
      description={text.detail}
      className="sm:max-w-110"
      footer={
        <>
          <Button size="md" onClick={() => answer("saved")}>
            {saved}
          </Button>
          <Button size="md" variant="primary" onClick={() => answer("recover")}>
            {recover}
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
  );
}

/** The path form: typing, waiting for the server, or showing why it failed. */
type Submit =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "failed"; readonly message: string };

function PathDialog() {
  const mode = useStore(pathDialog, (s) => s.mode);
  const store = useModelStore();
  const [path, setPath] = useState("");
  const [submit, setSubmit] = useState<Submit>({ kind: "idle" });
  const error = submit.kind === "failed" ? submit.message : null;
  const busy = submit.kind === "busy";
  const errorId = useId();
  if (mode === null) return null;
  const close = () => {
    pathDialog.setState({ mode: null });
    setSubmit({ kind: "idle" });
  };
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const target = path.trim();
    if (target === "" || busy) return;
    setSubmit({ kind: "busy" });
    try {
      const done =
        mode === "open"
          ? await openFolder(store, target)
          : await saveProject(store, { dir: target });
      if (done) close();
      else setSubmit({ kind: "idle" });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setSubmit({
        kind: "failed",
        message: `${t("projects.openFailed", { path: target })}: ${reason}`,
      });
    }
  };
  const formId = `${errorId}-form`;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && close()}
      title={t(mode === "open" ? "projects.open.title" : "projects.saveAs.title")}
      description={t(mode === "open" ? "projects.open.description" : "projects.saveAs.description")}
      className="sm:max-w-120"
      footer={
        <>
          <Button size="md" onClick={close}>
            {t("unsaved.cancel")}
          </Button>
          <Button
            size="md"
            variant="primary"
            type="submit"
            form={formId}
            disabled={path.trim() === "" || busy}
          >
            {t(mode === "open" ? "projects.openButton" : "unsaved.save")}
          </Button>
        </>
      }
    >
      <form id={formId} className="flex flex-col gap-1.5 px-4 py-3" onSubmit={onSubmit}>
        <Input
          aria-label={t("projects.path")}
          placeholder={t("projects.path")}
          mono
          autoFocus
          value={path}
          onChange={(e) => setPath(e.currentTarget.value)}
          aria-invalid={error !== null || undefined}
          aria-describedby={error ? errorId : undefined}
          data-handle="projects:path"
        />
        {error && (
          <p id={errorId} role="alert" className="text-12 text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
