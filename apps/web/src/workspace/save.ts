import { showToast, type ToastAction } from "@unbuilt/ui";
import type { StoreApi } from "zustand";
import { desktopActions } from "../data/desktop.ts";
import { source } from "../data/source.ts";
import { t } from "../locales/t.ts";
import type { ModelState } from "../state/model-store.ts";
import { type SaveStep, saveFailure } from "./save-errors.ts";

/**
 * Saves the editor's document, and on failure says what went wrong in plain
 * words with the next steps that can fix it. The raw error goes to the console.
 */
export function saveProject(store: StoreApi<ModelState>, options: { dir?: string } = {}): void {
  const m = store.getState();
  const revision = m.project.revision;
  void source.save(m.history.present, revision, options).then(
    (r) => {
      store.getState().markSaved(r.revision);
      showToast({ id: "save", title: t("save.done", { revision: r.revision }) });
    },
    (err: unknown) => {
      console.error("Save failed:", err);
      const desktop = desktopActions();
      const folder = source.location();
      const failure = saveFailure(err, { pickFolder: desktop !== null, folder });
      const step = (s: SaveStep): ToastAction => ({
        label: t(`save.step.${s}`),
        handle: `save:${s}`,
        onSelect: () => {
          if (s === "retry") saveProject(store, options);
          else if (s === "saveAs")
            void desktop?.saveProjectDir().then((dir) => {
              if (dir !== null) saveProject(store, { dir });
            });
          else if (folder !== null) void desktop?.revealInFolder(folder);
        },
      });
      const [a, b, c] = failure.steps.map(step);
      showToast({
        id: "save",
        title: t("save.failedTitle", { revision }),
        description: t(`save.problem.${failure.problem}`),
        persistent: true,
        ...(a === undefined
          ? {}
          : {
              actions:
                c !== undefined && b !== undefined ? [a, b, c] : b !== undefined ? [a, b] : [a],
            }),
      });
    },
  );
}
