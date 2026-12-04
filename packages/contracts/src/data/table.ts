import { z } from "zod";
import { ObjectId } from "../ids.ts";
import { Name } from "../objects/common.ts";
import { TimeUnit } from "../units.ts";

// Typed tables in the model (docs/PARITY.md, Data): columns with a type each, rows of cells
// checked against them here, at the edge, so the compiler and engine never see a bad cell.

export const TableId = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/, "Table id must be a lowercase slug (letters, digits, _)")
  .brand<"TableId">();
export type TableId = z.infer<typeof TableId>;

export const ColumnName = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, "Column names are identifiers (letters, digits, _)");
export type ColumnName = z.infer<typeof ColumnName>;

/** Most rows one table holds: rows live in model.json and are hashed with it. */
export const MAX_TABLE_ROWS = 100_000;
export const MAX_TABLE_COLUMNS = 64;

const name = ColumnName;

/**
 * A column's type. `number` may name a unit for people (`kg`, `EUR`); it does not convert.
 * `duration` cells are numbers in `unit`, read by expressions as durations. `enum` cells are one
 * of `values`. `object` cells name a model object by id (validation checks it exists).
 */
export const Column = z.discriminatedUnion("type", [
  z
    .object({ name, type: z.literal("number"), unit: z.string().min(1).max(16).optional() })
    .strict(),
  z.object({ name, type: z.literal("string") }).strict(),
  z.object({ name, type: z.literal("duration"), unit: TimeUnit }).strict(),
  z
    .object({
      name,
      type: z.literal("enum"),
      values: z
        .array(z.string().min(1).max(120))
        .min(1)
        .max(256)
        .refine((v) => new Set(v).size === v.length, "Enum values must be distinct"),
    })
    .strict(),
  z.object({ name, type: z.literal("object") }).strict(),
]);
export type Column = z.infer<typeof Column>;
export type ColumnType = Column["type"];

export const Cell = z.union([z.number().finite(), z.string().max(1000)]);
export type Cell = z.infer<typeof Cell>;

/** Why a cell does not fit its column, or null when it does. */
export function cellProblem(column: Column, cell: Cell): string | null {
  switch (column.type) {
    case "number":
      return typeof cell === "number" ? null : "needs a number";
    case "duration":
      return typeof cell === "number" && cell >= 0 ? null : "needs a duration >= 0";
    case "string":
      return typeof cell === "string" ? null : "needs text";
    case "enum":
      return typeof cell === "string" && column.values.includes(cell)
        ? null
        : `needs one of ${column.values.join(", ")}`;
    case "object":
      return ObjectId.safeParse(cell).success ? null : "needs an object id";
  }
}

export const Table = z
  .object({
    id: TableId,
    name: Name,
    description: z.string().max(2000).optional(),
    columns: z
      .array(Column)
      .min(1)
      .max(MAX_TABLE_COLUMNS)
      .refine(
        (cols) => new Set(cols.map((c) => c.name)).size === cols.length,
        "Column names must be distinct",
      ),
    rows: z.array(z.array(Cell)).max(MAX_TABLE_ROWS).default([]),
  })
  .strict()
  .superRefine((t, ctx) => {
    let reported = 0;
    for (const [r, row] of t.rows.entries()) {
      if (reported >= 20) return;
      if (row.length !== t.columns.length) {
        ctx.addIssue({
          code: "custom",
          message: `row ${r + 1} has ${row.length} cells; the table has ${t.columns.length} columns`,
          path: ["rows", r],
        });
        reported++;
        continue;
      }
      for (const [c, column] of t.columns.entries()) {
        const problem = cellProblem(column, row[c] as Cell);
        if (problem === null) continue;
        ctx.addIssue({
          code: "custom",
          message: `row ${r + 1}, column ${column.name} ${problem}`,
          path: ["rows", r, c],
        });
        reported++;
      }
    }
  });
export type Table = z.infer<typeof Table>;
