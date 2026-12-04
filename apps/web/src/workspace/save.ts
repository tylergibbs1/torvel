import { showToast, type ToastAction } from "@torvel/ui";
import type { StoreApi } from "zustand";
import { desktopActions } from "../data/desktop.ts";
import { ServerError } from "../data/server/client.ts";
import { source } from "../data/source.ts";
import { t } from "../locales/t.ts";
import type { ModelState } from "../state/model-store.ts";
import { type SaveStep, saveFailure } from "./save-errors.ts";

/**
 * Saves the editor's document, and on failure says what went wrong in plain
 * words with the next steps that can fix it. The raw error goes to the console.
 * A project with no folder yet (a bundled sample, a new project) asks for one in
 * the desktop app. Resolves true once the project is written to a folder.
 */
export async function saveProject(
  store: StoreApi<ModelState>,
  options: { dir?: string } = {},
): Promise<boolean> {
  const desktop = desktopActions();
  if (options.dir === undefined && source.location() === null && desktop !== null) {
    const dir = await desktop.saveProjectDir();
    return dir === null ? false : saveProject(store, { dir });
  }
  const revision = store.getState().project.revision;
  const document = store.getState().beginSave();
  try {
    const r = await source.save(document, revision, options);
    // Nothing was written without a folder: the edits stay unsaved, and the toast says why.
    if (r.savedTo === null) throw new ServerError("no_project", "The project has no folder yet");
    store.getState().endSave(document, { revision: r.revision });
    showToast({ id: "save", title: t("save.done", { revision: r.revision }) });
    return true;
  } catch (err) {
    store.getState().endSave(document, "failed");
    console.error("Save failed:", err);
    showSaveFailure(store, err, revision, options);
    return false;
  }
}

function showSaveFailure(
  store: StoreApi<ModelState>,
  err: unknown,
  revision: number,
  options: { dir?: string },
): void {
  const desktop = desktopActions();
  const folder = source.location();
  const failure = saveFailure(err, { pickFolder: desktop !== null, folder });
  const step = (s: SaveStep): ToastAction => ({
    label: t(`save.step.${s}`),
    handle: `save:${s}`,
    onSelect: () => {
      if (s === "retry") void saveProject(store, options);
      else if (s === "saveAs")
        void desktop?.saveProjectDir().then((dir) => {
          if (dir !== null) void saveProject(store, { dir });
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
          actions: c !== undefined && b !== undefined ? [a, b, c] : b !== undefined ? [a, b] : [a],
        }),
  });
}
