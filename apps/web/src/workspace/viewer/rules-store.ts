import type { Project } from "@torvel/contracts";
import { useEffect } from "react";
import { type StoreApi, useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { source } from "../../data/source.ts";
import type { ViewerParameterInput, ViewerRules } from "../../data/viewer.ts";
import { t } from "../../locales/t.ts";
import type { ModelState } from "../../state/model-store.ts";
import { recordServerStep } from "../server-undo.ts";

/** The server's project as the owner's Allow in Viewer controls read it. */
export type RulesLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly project: Project };

const LOADING: RulesLoad = { kind: "loading" };
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

const rulesStore = createStore<{ readonly load: RulesLoad }>()(() => ({ load: LOADING }));

async function loadRules(): Promise<void> {
  const rules = source.viewerRules;
  if (rules === null) return;
  try {
    rulesStore.setState({ load: { kind: "ready", project: await rules.project() } });
  } catch (err) {
    rulesStore.setState({ load: { kind: "failed", message: message(err) } });
  }
}

/**
 * Keeps the rules current while Properties is open: read once, then again on every model
 * revision (an edit, an undo, an agent's change). Mount it once.
 */
export function useFollowViewerRules(): void {
  useEffect(() => {
    if (source.viewerRules === null) return;
    void loadRules();
    return source.subscribeRevision(() => void loadRules());
  }, []);
}

export const useViewerRules = (): RulesLoad => useStore(rulesStore, (s) => s.load);

/** Retry after a failed read. */
export const reloadViewerRules = (): Promise<void> => loadRules();

/** Runs one rules change as an undoable step; resolves to the server's reason when it refuses. */
async function change(
  store: StoreApi<ModelState>,
  label: string,
  call: (rules: ViewerRules) => Promise<number>,
): Promise<string | null> {
  const rules = source.viewerRules;
  if (rules === null) return null;
  try {
    const revision = await call(rules);
    recordServerStep(store, label, revision, {
      revert: async (r) => {
        const made = await rules.revert(r);
        await loadRules();
        return made;
      },
      failed: () => t("viewer.allow.undoFailed"),
    });
    await loadRules();
    return null;
  } catch (err) {
    return message(err);
  }
}

export function allowInViewer(
  store: StoreApi<ModelState>,
  parameter: ViewerParameterInput,
): Promise<string | null> {
  return change(store, t("viewer.allow.step", { label: parameter.label }), (rules) =>
    rules.allow(parameter),
  );
}

export function stopAllowingInViewer(
  store: StoreApi<ModelState>,
  id: string,
  label: string,
): Promise<string | null> {
  return change(store, t("viewer.allow.stopStep", { label }), (rules) => rules.disallow(id));
}
