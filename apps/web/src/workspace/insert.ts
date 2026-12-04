import type { StoreApi } from "zustand";
import type { BlockKind } from "../data/types.ts";
import type { ModelState } from "../state/model-store.ts";
import { useUi } from "../state/ui-store.ts";
import { COLUMN_STEP } from "./process/geometry.ts";

/**
 * Inserts a block one column right of the rightmost block, shows it on the flowchart and selects
 * it. The one insert path for the Palette, its Insert popover and ⌘K, so they place alike.
 */
export function insertBlock(store: StoreApi<ModelState>, kind: BlockKind): void {
  const xs = Object.values(store.getState().history.present.diagram).map((p) => p.x);
  const id = store
    .getState()
    .addBlock(kind, { x: xs.length ? Math.max(...xs) + COLUMN_STEP : 0, y: 128 });
  const ui = useUi.getState();
  ui.setTab("process");
  ui.select([id]);
}
