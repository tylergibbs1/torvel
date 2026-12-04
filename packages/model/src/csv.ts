import { TorvelError } from "@torvel/contracts";
import { IMPORT_LIMITS, type Limits, within } from "./import-limits.ts";

/**
 * RFC 4180 parser (quoted fields, CRLF or LF, optional BOM). Blank lines are skipped. A file
 * over an import limit is refused with that limit as soon as the parser reaches it.
 */
export function parseCsv(text: string, limits: Limits = IMPORT_LIMITS): string[][] {
  within("fileBytes", text.length, limits);
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  /** Whether the row had a quoted field: `""` alone is a row holding one empty cell. */
  let rowQuoted = false;
  let i = 0;
  const endField = () => {
    row.push(field);
    field = "";
    within("columns", row.length, limits);
  };
  const endRow = () => {
    endField();
    if (rowQuoted || !(row.length === 1 && row[0] === "")) rows.push(row);
    row = [];
    rowQuoted = false;
    within("rows", rows.length, limits);
  };
  while (i < src.length) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") {
      quoted = true;
      rowQuoted = true;
    } else if (c === ",") endField();
    else if (c === "\n") endRow();
    else if (c === "\r") {
      if (src[i + 1] === "\n") i++;
      endRow();
    } else field += c;
    i++;
  }
  if (quoted) throw new TorvelError("invalid_input", "CSV ends inside a quoted field");
  if (field !== "" || row.length > 0) endRow();
  return rows;
}

export type CsvCell = string | number | boolean | null;

/**
 * Formats rows as CSV. Text cells that a spreadsheet would run as a formula
 * (leading `=`, `+`, `-`, `@`, tab, CR) are prefixed with `'`.
 */
export function formatCsv(rows: readonly (readonly CsvCell[])[]): string {
  return rows.map((r) => r.map(formatCell).join(",")).join("\r\n") + (rows.length ? "\r\n" : "");
}

function formatCell(cell: CsvCell): string {
  if (cell === null) return "";
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) throw new TypeError("CSV cells must be finite numbers");
    return String(cell);
  }
  if (typeof cell === "boolean") return cell ? "true" : "false";
  const safe = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
