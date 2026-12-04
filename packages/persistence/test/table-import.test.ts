import { describe, expect, it } from "vitest";
import { importTableCsv, importTableXlsx } from "../src/index.ts";
import { xlsx } from "./fixtures/xlsx.ts";

const target = { id: "orders", name: "Orders" };

describe("importing a table from a workbook", () => {
  it("reads a sheet exactly as it reads the same data as CSV", async () => {
    const book = xlsx({
      Notes: [["ignore me"]],
      Orders: [
        ["At (s)", "SKU", "Qty"],
        [0.5, "a", 2],
        [1.25, 'b, "big"', 3],
        [4, "a", 1],
      ],
    });
    const csv = 'At (s),SKU,Qty\n0.5,a,2\n1.25,"b, ""big""",3\n4,a,1\n';
    const fromSheet = await importTableXlsx(book, target, undefined, "Orders");
    expect(fromSheet).toEqual(importTableCsv(csv, target));
    expect(fromSheet.table?.columns.map((c) => `${c.name}:${c.type}`)).toEqual([
      "at_s:number",
      "sku:string",
      "qty:number",
    ]);
  });

  it("reads the first sheet by default, dates as ISO text, and checks cells against a mapping", async () => {
    // Serial 45000 is 2023-03-15 in the 1900 date system.
    const book = xlsx({
      Log: [
        ["When", "Minutes"],
        [{ date: 45000 }, "soon"],
      ],
    });
    const { table, report } = await importTableXlsx(book, target, [
      { from: "When", name: "when", type: "string" },
      { from: "Minutes", name: "minutes", type: "duration", unit: "min" },
    ]);
    expect(table).toBeNull();
    expect(report.preview).toEqual([["2023-03-15T00:00:00.000Z", "soon"]]);
    expect(report.issues.map((i) => i.path)).toEqual([[2, "minutes"]]);
  });

  it("names a missing sheet and refuses a file that is not a workbook", async () => {
    await expect(
      importTableXlsx(xlsx({ A: [["x"]] }), target, undefined, "B"),
    ).rejects.toMatchObject({
      code: "invalid_input",
      message: 'The workbook has no sheet "B"',
    });
    await expect(
      importTableXlsx(new TextEncoder().encode("a,b\n1,2\n"), target),
    ).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});
