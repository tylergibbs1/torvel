import { useEffect } from "react";
import { type StoreApi, useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { desktopActions, desktopDocument } from "../data/desktop.ts";
import type { SampleName } from "../data/server/protocol.ts";
import { type RecentProject, source } from "../data/source.ts";
import { t } from "../locales/t.ts";
import type { ModelState } from "../state/model-store.ts";
import { openProject } from "./project-switch.ts";
import { saveProject } from "./save.ts";

/**
 * New, open and save-as. The desktop app picks folders natively; the browser build types a path
 * on the computer that runs the server (the server checks it against its allowed roots), since a
 * browser cannot hand a local folder to that server.
 */
export const pathDialog = createStore<{ mode: "open" | "openReadOnly" | "saveAs" | null }>()(
  () => ({ mode: null }),
);

export const newProject = (store: StoreApi<ModelState>) =>
  openProject(store, { kind: "new", name: t("projects.blankName") });

export const newFromSample = (store: StoreApi<ModelState>, name: SampleName) =>
  openProject(store, { kind: "sample", name });

export const openFolder = (
  store: StoreApi<ModelState>,
  path: string,
  options: { readonly readOnly?: boolean } = {},
) => openProject(store, { kind: "folder", path, readOnly: options.readOnly ?? false });

export async function startOpen(
  store: StoreApi<ModelState>,
  options: { readonly readOnly?: boolean } = {},
): Promise<void> {
  const desktop = desktopActions();
  if (desktop === null) {
    pathDialog.setState({ mode: options.readOnly ? "openReadOnly" : "open" });
    return;
  }
  const dir = await desktop.openProjectDir();
  if (dir !== null) await openFolder(store, dir, options);
}

export async function startSaveAs(store: StoreApi<ModelState>): Promise<void> {
  const desktop = desktopActions();
  if (desktop === null) {
    pathDialog.setState({ mode: "saveAs" });
    return;
  }
  const dir = await desktop.saveProjectDir();
  if (dir !== null) await saveProject(store, { dir });
}

const recentStore = createStore<{ list: readonly RecentProject[] }>()(() => ({ list: [] }));

/** The recent list, newest first, for the header menu and the start card. */
export const useRecentProjects = (): readonly RecentProject[] =>
  useStore(recentStore, (s) => s.list);

/**
 * Reads the server's recent list once per page (the workspace reloads after every switch) and, in
 * the desktop app, mirrors it into File ▸ Open Recent and opens what is picked there. Mount once.
 */
export function useWireRecentProjects(store: StoreApi<ModelState>): void {
  useEffect(() => {
    const projects = source.projects;
    if (projects === null) return;
    let alive = true;
    const desktop = desktopDocument();
    void projects.recent().then(
      (list) => {
        if (!alive) return;
        recentStore.setState({ list });
        desktop?.setRecent(list.map(({ path, name, exists }) => ({ path, name, exists })));
      },
      (err: unknown) => console.error("Could not read recent projects:", err),
    );
    const off = desktop?.onOpenRecent((path) => void openFolder(store, path));
    return () => {
      alive = false;
      off?.();
    };
  }, [store]);
}
