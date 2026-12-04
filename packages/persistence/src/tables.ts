import {
  type Cell,
  Column,
  cellProblem,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  Table,
  TorvelError,
  type ValidationIssue,
} from "@torvel/contracts";
import {
  type CellValue,
  InvalidInputError,
  InvalidSpreadsheetError,
  readSheet,
  type SheetData,
  SheetNotFoundError,
} from "read-excel-file/node";
import { z } from "zod";
import { formatCsv, parseCsv } from "./csv.ts";

// CSV in and out of model tables (packages/contracts/src/data/table.ts).

/** One table column read from the CSV header `from` (case-insensitive). */
const from = { from: z.string().min(1) };
const [numberColumn, stringColumn, durationColumn, enumColumn, objectColumn] = Column.options;
export const ColumnMapping = z
  .discriminatedUnion("type", [
    numberColumn.extend(from),
    stringColumn.extend(from),
    durationColumn.extend(from),
    enumColumn.extend(from),
    objectColumn.extend(from),
  ])
  .describe(
    'CSV header `from` becomes column `name` of `type` (number, string, duration with unit, enum with values, object). Example: {"from": "Arrival (s)", "name": "at", "type": "duration", "unit": "s"}.',
  );
export type ColumnMapping = z.infer<typeof ColumnMapping>;

export interface TableImport {
  /** The table, or null when a cell does not fit its column. */
  readonly table: Table | null;
  readonly report: {
    readonly rows: number;
    readonly columns: Column[];
    /** CSV headers no column reads. */
    readonly ignored: string[];
    /** The first rows as they will be stored. */
    readonly preview: Cell[][];
    /** Cells that do not fit (at most 50), with the CSV row number (header is row 1). */
    readonly issues: ValidationIssue[];
  };
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const asNumber = (s: string): number | null => (NUMBER.test(s) ? Number(s) : null);

/** Number columns where every cell is a number, text otherwise; names from the header. */
function inferred(
  header: readonly string[],
  rows: readonly (readonly string[])[],
): ColumnMapping[] {
  return header.map((from, i) => {
    const name = from
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const numeric = rows.every((r) => asNumber((r[i] ?? "").trim()) !== null);
    return {
      from,
      name: /^[a-z]/.test(name) ? name : `c_${name || i + 1}`,
      type: numeric ? "number" : "string",
    };
  });
}

type Target = { readonly id: string; readonly name: string };

/**
 * Reads `text` as a table. `columns` maps headers to typed columns (all headers, guessed as
 * number or text, when omitted). Every cell is checked against its column; the report lists
 * the problems instead of throwing, so a dry run shows them all.
 */
export function importTableCsv(
  text: string,
  target: Target,
  columns?: readonly ColumnMapping[],
): TableImport {
  return importTableGrid(parseCsv(text), target, columns);
}

/** A spreadsheet cell as the text a CSV of it would hold (dates as ISO 8601, empty as ""). */
function sheetCellText(cell: CellValue | null): string {
  if (cell === null) return "";
  if (cell instanceof Date) return cell.toISOString();
  return String(cell);
}

/**
 * Reads one sheet of an .xlsx workbook (the first when `sheet` is omitted) as a table, exactly
 * as `importTableCsv` reads a CSV of it: the first row is the header.
 */
export async function importTableXlsx(
  bytes: Uint8Array,
  target: Target,
  columns?: readonly ColumnMapping[],
  sheet?: string,
): Promise<TableImport> {
  let data: SheetData;
  try {
    data =
      sheet === undefined
        ? await readSheet(Buffer.from(bytes))
        : await readSheet(Buffer.from(bytes), sheet);
  } catch (err) {
    if (err instanceof SheetNotFoundError)
      throw new TorvelError("invalid_input", `The workbook has no sheet "${sheet}"`);
    if (err instanceof InvalidInputError || err instanceof InvalidSpreadsheetError)
      throw new TorvelError("invalid_input", `Not a readable .xlsx workbook: ${err.message}`);
    throw err;
  }
  return importTableGrid(
    data.map((row) => row.map(sheetCellText)),
    target,
    columns,
  );
}

function importTableGrid(
  grid: readonly (readonly string[])[],
  target: Target,
  columns?: readonly ColumnMapping[],
): TableImport {
  const [rawHeader, ...rows] = grid;
  if (rawHeader === undefined) throw new TorvelError("invalid_input", "The file is empty");
  if (rows.length > MAX_TABLE_ROWS)
    throw new TorvelError(
      "too_large",
      `The file has ${rows.length} rows; a table holds ${MAX_TABLE_ROWS}`,
    );
  const header = rawHeader.map((h) => h.trim());
  const mapping = columns ?? inferred(header, rows);
  if (mapping.length > MAX_TABLE_COLUMNS)
    throw new TorvelError("too_large", `A table holds ${MAX_TABLE_COLUMNS} columns`);
  const lower = header.map((h) => h.toLowerCase());
  const indexes = mapping.map((m) => {
    const i = lower.indexOf(m.from.trim().toLowerCase());
    if (i < 0)
      throw new TorvelError(
        "invalid_input",
        `The file has no "${m.from}" column; found: ${header.join(", ") || "(none)"}`,
      );
    return i;
  });
  const typed: Column[] = mapping.map(({ from: _from, ...c }) => Column.parse(c));

  const issues: ValidationIssue[] = [];
  const cells = rows.map((row, r) =>
    typed.map((column, c) => {
      const raw = (row[indexes[c] as number] ?? "").trim();
      const n = asNumber(raw);
      const cell: Cell = column.type === "number" || column.type === "duration" ? (n ?? raw) : raw;
      const problem = cellProblem(column, cell);
      if (problem !== null && issues.length < 50)
        issues.push({
          severity: "error",
          code: "schema",
          message: `Row ${r + 2}, ${column.name}: "${raw}" ${problem}`,
          path: [r + 2, column.name],
        });
      return cell;
    }),
  );
  const parsed =
    issues.length === 0 ? Table.safeParse({ ...target, columns: typed, rows: cells }) : null;
  if (parsed && !parsed.success)
    throw new TorvelError("invalid_input", parsed.error.issues.map((i) => i.message).join("; "));
  return {
    table: parsed?.data ?? null,
    report: {
      rows: rows.length,
      columns: typed,
      ignored: header.filter((_, i) => !indexes.includes(i)),
      preview: cells.slice(0, 5),
      issues,
    },
  };
}

/** The table as CSV: a header of column names, then its rows. */
export function exportTableCsv(table: Table): string {
  return formatCsv([table.columns.map((c) => c.name), ...table.rows]);
}
