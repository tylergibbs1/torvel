import {
  type Cell,
  type Column,
  type ColumnType,
  cellProblem,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  Table,
} from "@torvel/contracts";
import { parseCsv } from "@torvel/model";
import { t } from "../locales/t.ts";
import type { ModelDocument } from "./types.ts";

// Edits to a model table in the editor. Each returns the next table, already checked against the
// contract, or the reason it cannot be made; the caller commits a table as one undo step, so a
// half-applied edit or a cell that does not fit its column never reaches the document.

export type TableEdit =
  | { readonly ok: true; readonly table: Table }
  | { readonly ok: false; readonly reason: string };

const refuse = (reason: string): TableEdit => ({ ok: false, reason });

/** Where a cell is, as people count: "row 3, rate". */
const at = (table: Table, row: number, col: number) =>
  t("table.cellAt", { row: row + 1, column: table.columns[col]?.name ?? "" });

/** The text a cell shows and is edited as. */
export const cellText = (cell: Cell | undefined): string =>
  cell === undefined ? "" : String(cell);

/** Why `cell` does not fit `column`, in the editor's words, or null. */
function problem(column: Column, cell: Cell): string | null {
  if (cellProblem(column, cell) === null) return null;
  switch (column.type) {
    case "number":
      return t("table.needsNumber");
    case "duration":
      return t("table.needsDuration");
    case "string":
      return t("table.needsText");
    case "enum":
      return t("table.needsOneOf", { values: column.values.join(", ") });
    case "object":
      return t("table.needsObject");
  }
}

/** Reads typed text as a cell of `column`: numbers for number and duration columns. */
export function parseCell(
  column: Column,
  text: string,
): { readonly ok: true; readonly cell: Cell } | { readonly ok: false; readonly reason: string } {
  const s = text.trim();
  const numeric = column.type === "number" || column.type === "duration";
  const cell: Cell = numeric && s !== "" && Number.isFinite(Number(s)) ? Number(s) : s;
  const why = problem(column, cell);
  return why === null ? { ok: true, cell } : { ok: false, reason: why };
}

function checked(table: Table): TableEdit {
  const parsed = Table.safeParse(table);
  if (parsed.success) return { ok: true, table: parsed.data };
  return refuse(t("table.invalid", { detail: parsed.error.issues[0]?.message ?? "" }));
}

export function setCell(table: Table, row: number, col: number, text: string): TableEdit {
  const column = table.columns[col];
  if (column === undefined || table.rows[row] === undefined) return refuse(t("table.noCell"));
  const parsed = parseCell(column, text);
  if (!parsed.ok) return refuse(`${at(table, row, col)}: ${parsed.reason}`);
  if (table.rows[row]?.[col] === parsed.cell) return { ok: true, table };
  return checked({
    ...table,
    rows: table.rows.map((r, i) =>
      i === row ? r.map((c, j) => (j === col ? parsed.cell : c)) : r,
    ),
  });
}

/**
 * Cells copied from a spreadsheet (tab-separated, or comma-separated when no tab is present)
 * laid over the table from (row, col), adding rows below as needed. Cells past the last column
 * are dropped. A first row of column names is skipped. One cell that does not fit refuses the
 * whole paste and says which, so a paste is all or nothing.
 */
export function pasteAt(table: Table, text: string, row: number, col: number): TableEdit {
  const tabbed = text.includes("\t");
  const grid = tabbed
    ? text
        .replace(/\r/g, "")
        .replace(/\n$/, "")
        .split("\n")
        .map((r) => r.split("\t"))
    : parseCsv(text);
  const names = table.columns.slice(col).map((c) => c.name.toLowerCase());
  const header =
    grid[0] !== undefined &&
    grid[0].length > 0 &&
    grid[0].every((h, i) => h.trim().toLowerCase() === names[i]);
  const cells = header ? grid.slice(1) : grid;
  if (cells.length === 0) return { ok: true, table };
  if (row + cells.length > MAX_TABLE_ROWS)
    return refuse(t("table.tooManyRows", { max: MAX_TABLE_ROWS.toLocaleString() }));
  const rows = table.rows.map((r) => [...r]);
  for (const [i, pasted] of cells.entries()) {
    const r = row + i;
    const target = rows[r] ?? blankRow(table.columns);
    rows[r] = target;
    for (const [j, text] of pasted.entries()) {
      const c = col + j;
      const column = table.columns[c];
      if (column === undefined) break;
      const parsed = parseCell(column, text);
      if (!parsed.ok) return refuse(`${at(table, r, c)}: ${parsed.reason}`);
      target[c] = parsed.cell;
    }
  }
  return checked({ ...table, rows });
}

/** A new row's cells: zero for numbers and durations, the first choice for a choice column. */
function blankRow(columns: readonly Column[]): Cell[] {
  return columns.map((c) => blankCell(c));
}

function blankCell(column: Column, objectId = ""): Cell {
  switch (column.type) {
    case "number":
    case "duration":
      return 0;
    case "enum":
      return column.values[0] ?? "";
    case "object":
      return objectId;
    case "string":
      return "";
  }
}

/** Why rows cannot be added to `table` in `doc` right now, or null. */
export function addRowBlocked(table: Table, doc: ModelDocument): string | null {
  if (table.rows.length >= MAX_TABLE_ROWS)
    return t("table.tooManyRows", { max: MAX_TABLE_ROWS.toLocaleString() });
  if (table.columns.some((c) => c.type === "object") && doc.order.length === 0)
    return t("table.needsBlocksForObjects");
  return null;
}

/** Adds a row after `after` (at the end when omitted) with blank cells; object cells name the first block. */
export function addRow(table: Table, doc: ModelDocument, after?: number): TableEdit {
  const blocked = addRowBlocked(table, doc);
  if (blocked !== null) return refuse(blocked);
  const row = table.columns.map((c) => blankCell(c, doc.order[0]));
  const at = after === undefined ? table.rows.length : after + 1;
  return checked({ ...table, rows: [...table.rows.slice(0, at), row, ...table.rows.slice(at)] });
}

export function removeRows(table: Table, rows: ReadonlySet<number>): Table {
  return { ...table, rows: table.rows.filter((_, i) => !rows.has(i)) };
}

/** A column name not yet used: "value", "value_2", … */
function freshName(table: Table, base: string): string {
  const used = new Set(table.columns.map((c) => c.name));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** The column `type` starts as: durations in minutes, a choice of two placeholder values. */
function columnOf(name: string, type: ColumnType): Column {
  switch (type) {
    case "duration":
      return { name, type, unit: "min" };
    case "enum":
      return { name, type, values: ["a", "b"] };
    default:
      return { name, type };
  }
}

export function addColumn(table: Table, type: ColumnType, doc: ModelDocument): TableEdit {
  if (table.columns.length >= MAX_TABLE_COLUMNS)
    return refuse(t("table.tooManyColumns", { max: MAX_TABLE_COLUMNS }));
  if (type === "object" && table.rows.length > 0 && doc.order.length === 0)
    return refuse(t("table.needsBlocksForObjects"));
  const column = columnOf(freshName(table, type === "string" ? "text" : type), type);
  return checked({
    ...table,
    columns: [...table.columns, column],
    rows: table.rows.map((r) => [...r, blankCell(column, doc.order[0])]),
  });
}

export function removeColumn(table: Table, col: number): TableEdit {
  if (table.columns.length <= 1) return refuse(t("table.lastColumn"));
  return checked({
    ...table,
    columns: table.columns.filter((_, j) => j !== col),
    rows: table.rows.map((r) => r.filter((_, j) => j !== col)),
  });
}

/**
 * Replaces a column's definition (name, type, unit or choices). Cells are read again as text
 * under the new type; the first that does not fit refuses the change and says where.
 */
export function setColumn(table: Table, col: number, column: Column): TableEdit {
  if (table.columns.some((c, j) => j !== col && c.name === column.name))
    return refuse(t("table.duplicateColumn", { name: column.name }));
  const rows: Cell[][] = [];
  for (const [r, row] of table.rows.entries()) {
    const parsed = parseCell(column, cellText(row[col]));
    if (!parsed.ok)
      return refuse(`${t("table.cellAt", { row: r + 1, column: column.name })}: ${parsed.reason}`);
    rows.push(row.map((c, j) => (j === col ? parsed.cell : c)));
  }
  return checked({
    ...table,
    columns: table.columns.map((c, j) => (j === col ? column : c)),
    rows,
  });
}

/** Column names are identifiers: what people type becomes one, or null when nothing is left. */
export function columnName(text: string): string | null {
  const s = text
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (s === "") return null;
  return /^[A-Za-z]/.test(s) ? s.slice(0, 64) : `c_${s}`.slice(0, 64);
}

/** A table id from its name: a lowercase slug not used by `tables`. */
export function tableIdFor(name: string, tables: readonly Table[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^(?![a-z])/, "t_")
      .slice(0, 56) || "table";
  const used = new Set(tables.map((x) => x.id as string));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** An empty table with one number column, named "Table N" after the tables there are. */
export function newTable(tables: readonly Table[]): Table {
  const names = new Set(tables.map((x) => x.name));
  let n = tables.length + 1;
  while (names.has(t("table.defaultName", { n }))) n++;
  const name = t("table.defaultName", { n });
  return Table.parse({
    id: tableIdFor(name, tables),
    name,
    columns: [{ name: "value", type: "number" }],
    rows: [],
  });
}

/** Names of the blocks that read table `id` (a Table source's arrivals). */
export function tableReaders(doc: ModelDocument, id: string): string[] {
  return doc.order.flatMap((b) => {
    const block = doc.blocks[b];
    return block?.kind === "tableSource" && block.arrivals.table === id ? [block.name] : [];
  });
}
