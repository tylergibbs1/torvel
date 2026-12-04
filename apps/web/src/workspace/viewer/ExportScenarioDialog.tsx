import { Button, Dialog, Field, Input } from "@torvel/ui";
import { type FormEvent, useId, useState } from "react";
import { useStore } from "zustand";
import { source } from "../../data/source.ts";
import { t } from "../../locales/t.ts";
import { useUi } from "../../state/ui-store.ts";
import { viewerStore } from "./viewer-store.ts";

/** "Three operators" → "three_operators": a scenario id the name reads as. */
export function scenarioIdOf(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return /^[a-z]/.test(slug) ? slug : `s_${slug || "viewer"}`;
}

type Submit =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "done"; readonly path: string };

/** Writes the viewer's changes in the open scenario as a new scenario file for the owner. */
export function ExportScenarioDialog() {
  const open = useStore(viewerStore, (s) => s.exporting);
  const scenario = useUi((s) => s.scenario);
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [submit, setSubmit] = useState<Submit>({ kind: "idle" });
  const formId = useId();
  if (!open || source.viewer === null) return null;
  const viewer = source.viewer;
  const close = () => {
    viewerStore.setState({ exporting: false });
    setSubmit({ kind: "idle" });
  };
  const ready = name.trim() !== "" && path.trim() !== "" && submit.kind !== "busy";
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setSubmit({ kind: "busy" });
    try {
      const written = await viewer.exportScenario({
        from: scenario,
        id: scenarioIdOf(name),
        name: name.trim(),
        path: path.trim(),
      });
      setSubmit({ kind: "done", path: written });
    } catch (err) {
      setSubmit({ kind: "failed", message: err instanceof Error ? err.message : String(err) });
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title={t("viewer.export.title")}
      description={t("viewer.export.description")}
      className="sm:max-w-120"
      footer={
        submit.kind === "done" ? (
          <Button size="md" variant="primary" onClick={close}>
            {t("viewer.export.close")}
          </Button>
        ) : (
          <>
            <Button size="md" onClick={close}>
              {t("unsaved.cancel")}
            </Button>
            <Button size="md" variant="primary" type="submit" form={formId} disabled={!ready}>
              {t("viewer.export.submit")}
            </Button>
          </>
        )
      }
    >
      {submit.kind === "done" ? (
        <p
          className="px-4 py-3 text-13 text-foreground"
          role="status"
          data-handle="viewer:exported"
        >
          {t("viewer.export.done", { path: submit.path })}
        </p>
      ) : (
        <form id={formId} className="flex flex-col gap-1 px-4 py-3" onSubmit={onSubmit}>
          <Field label={t("viewer.export.name")}>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              data-handle="viewer:export:name"
            />
          </Field>
          <Field label={t("viewer.export.path")}>
            <Input
              mono
              placeholder={t("viewer.export.pathPlaceholder")}
              value={path}
              onChange={(e) => setPath(e.currentTarget.value)}
              data-handle="viewer:export:path"
            />
          </Field>
          {submit.kind === "failed" && (
            <p role="alert" className="text-12 text-danger">
              {submit.message}
            </p>
          )}
        </form>
      )}
    </Dialog>
  );
}
