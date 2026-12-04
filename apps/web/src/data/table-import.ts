import type { Column, ColumnType, Table, TimeUnit } from "@torvel/contracts";
import {
  type ColumnMapping,
  checkGrid,
  checkXlsxArchive,
  IMPORT_LIMITS,
  ImportLimitError,
  importTableGrid,
  parseCsv,
  type TableImport,
} from "@torvel/model";
import { t } from "../locales/t.ts";

// Importing a CSV or .xlsx file into a model table from the editor: the file is read here, in
// the page, and checked by the same importTableGrid the data.import_table command uses, so the
// dry-run preview and the import agree cell for cell.

/** One sheet of a workbook, or the one grid of a CSV file; the first row is the header. */
export interface SourceSheet {
  readonly name: string;
  readonly grid: readonly (readonly string[])[];
}

export const TABLE_FILE_TYPES = ".csv,.tsv,.txt,.xlsx";

const sheetText = (cell: unknown): string =>
  cell === null || cell === undefined
    ? ""
    : cell instanceof Date
      ? cell.toISOString()
      : String(cell);

/** Reads a picked file into sheets: one for a CSV or tab-separated file, each sheet of a workbook. */
export async function readTableFile(file: File): Promise<SourceSheet[]> {
  // The file is untrusted input: limits are checked before it is read or unzipped (SECURITY.md).
  if (file.size > IMPORT_LIMITS.fileBytes) throw new ImportLimitError("fileBytes");
  if (file.name.toLowerCase().endsWith(".xlsx")) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    checkXlsxArchive(bytes);
    const { default: readXlsxFile } = await import("read-excel-file/browser");
    const sheets = await readXlsxFile(new Blob([bytes]));
    for (const s of sheets) checkGrid(s.data);
    return sheets.map((s) => ({ name: s.sheet, grid: s.data.map((r) => r.map(sheetText)) }));
  }
  const text = await file.text();
  const tabbed = !text.includes(",") || text.split("\n", 1)[0]?.includes("\t");
  const grid = tabbed
    ? text
        .replace(/\r/g, "")
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => l.split("\t"))
    : parseCsv(text);
  checkGrid(grid);
  return [{ name: file.name, grid }];
}

/** The column mapping the importer guesses (number or text per header), editable in the preview. */
export function guessMapping(sheet: SourceSheet, target: Table): ColumnMapping[] {
  const header = sheet.grid[0] ?? [];
  const { report } = importTableGrid(sheet.grid, target);
  return report.columns.map((c, i) => ({ ...c, from: (header[i] ?? "").trim() }));
}

/** The distinct values of one source column, for a choice column (at most 256). */
function distinct(sheet: SourceSheet, from: string): string[] {
  const i = (sheet.grid[0] ?? []).findIndex((h) => h.trim() === from);
  const values = new Set(
    sheet.grid
      .slice(1)
      .map((r) => (r[i] ?? "").trim())
      .filter((v) => v !== ""),
  );
  return [...values].slice(0, 256);
}

/** `mapping` with its column retyped; a choice column offers the values the column holds. */
export function retype(
  sheet: SourceSheet,
  mapping: ColumnMapping,
  type: ColumnType,
  unit: TimeUnit = "min",
): ColumnMapping {
  const { from, name } = mapping;
  switch (type) {
    case "duration":
      return { from, name, type, unit };
    case "enum": {
      const values = distinct(sheet, from);
      return { from, name, type, values: values.length > 0 ? values : ["a"] };
    }
    default:
      return { from, name, type };
  }
}

/** The dry run: the table the import would make (or null) and its report. */
export function previewImport(
  sheet: SourceSheet,
  target: Table,
  mapping: readonly ColumnMapping[],
): TableImport {
  return importTableGrid(sheet.grid, { id: target.id, name: target.name }, mapping);
}

/** `target` with the imported columns and rows; its id, name and description stay. */
export function importedInto(target: Table, imported: Table): Table {
  return { ...target, columns: imported.columns as Column[], rows: imported.rows };
}

/** Why a file could not be read, in the catalogue's words for an import limit. */
export function readFailure(err: unknown): string {
  if (err instanceof ImportLimitError)
    return t(`table.limit.${err.limit}`, { max: err.max.toLocaleString() });
  return err instanceof Error ? err.message : String(err);
}
