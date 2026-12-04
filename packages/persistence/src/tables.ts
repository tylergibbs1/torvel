import { readFile, stat } from "node:fs/promises";
import { type Table, TorvelError } from "@torvel/contracts";
import {
  type ColumnMapping,
  checkGrid,
  checkXlsxArchive,
  formatCsv,
  IMPORT_LIMITS,
  ImportLimitError,
  importTableGrid,
  parseCsv,
  type TableImport,
  type TableTarget,
} from "@torvel/model";
import {
  type CellValue,
  InvalidInputError,
  InvalidSpreadsheetError,
  readSheet,
  type SheetData,
  SheetNotFoundError,
} from "read-excel-file/node";

// CSV and .xlsx files in and out of model tables; the typed reading is the model's
// importTableGrid, shared with the editor's import preview.

/** Reads `text` as CSV into a table, as `importTableGrid` reads a grid. */
export function importTableCsv(
  text: string,
  target: TableTarget,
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
  target: TableTarget,
  columns?: readonly ColumnMapping[],
  sheet?: string,
): Promise<TableImport> {
  checkXlsxArchive(bytes);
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
  checkGrid(data);
  return importTableGrid(
    data.map((row) => row.map(sheetCellText)),
    target,
    columns,
  );
}

/** The table as CSV: a header of column names, then its rows. */
export function exportTableCsv(table: Table): string {
  return formatCsv([table.columns.map((c) => c.name), ...table.rows]);
}

/**
 * Reads a file to import, refusing one over the import size limit before reading it: CSV and
 * spreadsheet files are untrusted input (SECURITY.md).
 */
export async function readImportFile(path: string): Promise<Buffer> {
  const info = await stat(path).catch(() => {
    throw new TorvelError("not_found", `Cannot read ${path}`);
  });
  if (info.size > IMPORT_LIMITS.fileBytes) throw new ImportLimitError("fileBytes");
  return readFile(path);
}
