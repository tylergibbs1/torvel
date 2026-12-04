import type { StoreApi } from "zustand";
import type { ModelState } from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";

/**
 * "Show on canvas": selects the blocks a change touches (those that exist yet) and brings a
 * canvas forward if a non-canvas view is showing. Agent activity stays open beside it.
 */
export function showOnCanvas(model: StoreApi<ModelState>, ids: readonly string[]): void {
  const ui = useUi.getState();
  ui.setDockTab("agent");
  const blocks = model.getState().history.present.blocks;
  const present = ids.filter((id) => blocks[id] !== undefined);
  if (present.length === 0) return;
  ui.select(present);
  if (ui.tab === "experiments" || ui.tab === "results") ui.setTab("process");
}
