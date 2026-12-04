import { Table } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import {
  addColumn,
  addRow,
  newTable,
  pasteAt,
  removeColumn,
  removeRows,
  setCell,
  setColumn,
  tableIdFor,
  tableReaders,
} from "../src/data/tables.ts";
import type { ModelDocument } from "../src/data/types.ts";
import { createModelStore } from "../src/state/model-store.ts";
import { useUi } from "../src/state/ui-store.ts";
import { addTable } from "../src/workspace/data/add-table.ts";

const RATES = Table.parse({
  id: "rates",
  name: "Rates",
  columns: [
    { name: "from", type: "duration", unit: "h" },
    { name: "rate", type: "number" },
    { name: "shift", type: "enum", values: ["day", "night"] },
  ],
  rows: [
    [0, 60, "day"],
    [0.5, 240, "night"],
  ],
});

const doc: ModelDocument = { ...sampleDocument(), tables: [RATES] };

const ok = (edit: ReturnType<typeof setCell>) => {
  if (!edit.ok) throw new Error(edit.reason);
  return edit.table;
};

describe("table edits", () => {
  it("set a cell by its column's type, and refuse one that does not fit with where and why", () => {
    expect(ok(setCell(RATES, 1, 1, " 300 ")).rows[1]).toEqual([0.5, 300, "night"]);
    expect(setCell(RATES, 1, 0, "-1")).toEqual({
      ok: false,
      reason: "Row 2, from: needs a duration of 0 or more",
    });
    expect(setCell(RATES, 0, 2, "evening")).toEqual({
      ok: false,
      reason: "Row 1, shift: needs one of day, night",
    });
    expect(setCell(RATES, 0, 1, "")).toMatchObject({ ok: false });
    // An edit that changes nothing returns the same table, so no undo step is recorded.
    expect(ok(setCell(RATES, 0, 1, "60"))).toBe(RATES);
  });

  it("paste a block from a spreadsheet: skips a header, grows rows, all or nothing", () => {
    const pasted = ok(pasteAt(RATES, "rate\tshift\n90\tnight\n120\tday\n30\tday\n", 1, 1));
    expect(pasted.rows).toEqual([
      [0, 60, "day"],
      [0.5, 90, "night"],
      [0, 120, "day"],
      [0, 30, "day"],
    ]);
    // Comma-separated text pastes too; cells past the last column are dropped.
    expect(ok(pasteAt(RATES, "1,2,day,extra", 0, 0)).rows[0]).toEqual([1, 2, "day"]);
    const refused = pasteAt(RATES, "90\tnight\nlots\tday", 0, 1);
    expect(refused).toEqual({ ok: false, reason: "Row 2, rate: needs a number" });
  });

  it("add and remove rows and columns; a type change rereads every cell", () => {
    expect(ok(addRow(RATES, doc, 0)).rows[1]).toEqual([0, 0, "day"]);
    expect(removeRows(RATES, new Set([0])).rows).toEqual([[0.5, 240, "night"]]);
    const more = ok(addColumn(RATES, "string", doc));
    expect(more.columns[3]).toEqual({ name: "text", type: "string" });
    expect(more.rows[0]).toEqual([0, 60, "day", ""]);
    expect(ok(addColumn(more, "string", doc)).columns[4]?.name).toBe("text_2");
    expect(ok(removeColumn(RATES, 2)).columns.map((c) => c.name)).toEqual(["from", "rate"]);
    expect(removeColumn(ok(removeColumn(ok(removeColumn(RATES, 2)), 1)), 0)).toMatchObject({
      ok: false,
      reason: "A table needs at least one column",
    });

    const asText = ok(setColumn(RATES, 1, { name: "rate", type: "string" }));
    expect(asText.rows.map((r) => r[1])).toEqual(["60", "240"]);
    expect(ok(setColumn(asText, 1, { name: "rate", type: "number" })).rows).toEqual(RATES.rows);
    expect(setColumn(RATES, 2, { name: "shift", type: "number" })).toEqual({
      ok: false,
      reason: "Row 1, shift: needs a number",
    });
    expect(setColumn(RATES, 1, { name: "from", type: "number" })).toMatchObject({ ok: false });
  });

  it("name new tables and ids, and find the blocks that read a table", () => {
    const first = newTable([]);
    expect(first).toMatchObject({ id: "table_1", name: "Table 1", rows: [] });
    expect(newTable([first]).id).toBe("table_2");
    expect(tableIdFor("Rates", [RATES])).toBe("rates_2");
    expect(tableIdFor("2024 plan", [])).toBe("t_2024_plan");
    expect(tableReaders(doc, "rates")).toEqual([]);
  });

  it("make every table edit one undo step: new, edit, delete, and back", () => {
    const store = createModelStore({ project: sampleProject, document: sampleDocument() });
    addTable(store, false);
    const made = store.getState().history.present.tables[0];
    expect(made?.name).toBe("Table 1");
    expect(useUi.getState().modal).toEqual({ kind: "table", table: made?.id, importing: false });
    if (made === undefined) throw new Error("no table");
    store.getState().setTable(ok(addRow(made, doc)), "Add row");
    store.getState().removeTable(made.id);
    expect(store.getState().history.present.tables).toEqual([]);
    store.getState().undo();
    expect(store.getState().history.present.tables[0]?.rows).toEqual([[0]]);
    store.getState().undo();
    store.getState().undo();
    expect(store.getState().history.present.tables).toEqual([]);
    useUi.getState().closeModal();
  });
});
