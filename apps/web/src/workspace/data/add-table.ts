import type { StoreApi } from "zustand";
import { newTable } from "../../data/tables.ts";
import { t } from "../../locales/t.ts";
import type { ModelState } from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";

/**
 * `data.newTable` and `data.importTable`: adds an empty table in one undo step and opens it in
 * the editor, on its import step when `importing`.
 */
export function addTable(store: StoreApi<ModelState>, importing: boolean): void {
  const model = store.getState();
  const table = newTable(model.history.present.tables);
  model.setTable(table, t("table.undoNew"));
  useUi.getState().openTable(table.id, importing);
}
