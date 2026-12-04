import { TorvelError } from "@torvel/contracts";
import { Inflate } from "fflate";

// Spreadsheet and CSV files are untrusted input (SECURITY.md). Every reader checks these limits
// at the boundary, before a cell is parsed: a file too large, a zip that inflates past what a
// table can hold (a zip bomb), or too many rows or columns is refused with the limit it broke.

export const IMPORT_LIMITS = {
  /** Bytes of the file as given: a CSV, or an .xlsx before it is unzipped. */
  fileBytes: 16 * 1024 * 1024,
  /** Bytes all of an .xlsx's parts inflate to, counted as they inflate. */
  uncompressedBytes: 64 * 1024 * 1024,
  /** Parts in an .xlsx zip (a workbook has a dozen or so, plus one per sheet). */
  zipEntries: 1_000,
  /** Rows of a CSV or a sheet, the header included. */
  rows: 200_000,
  /** Columns of a CSV or a sheet. */
  columns: 256,
} as const;

export type ImportLimit = keyof typeof IMPORT_LIMITS;

const WORDS: Readonly<Record<ImportLimit, (max: number) => string>> = {
  fileBytes: (max) => `The file is larger than ${max} bytes`,
  uncompressedBytes: (max) => `The workbook unpacks to more than ${max} bytes`,
  zipEntries: (max) => `The workbook has more than ${max} parts`,
  rows: (max) => `The file has more than ${max} rows`,
  columns: (max) => `The file has more than ${max} columns`,
};

/** A file broke one import limit; `limit` names it and `max` is its value. */
export class ImportLimitError extends TorvelError {
  readonly limit: ImportLimit;
  readonly max: number;
  constructor(limit: ImportLimit, max: number = IMPORT_LIMITS[limit]) {
    super("too_large", `${WORDS[limit](max)} (import limit ${limit})`);
    this.limit = limit;
    this.max = max;
  }
}

export type Limits = { readonly [L in ImportLimit]: number };

/** Throws when `count` is over the `limit`. */
export function within(limit: ImportLimit, count: number, limits: Limits = IMPORT_LIMITS): void {
  if (count > limits[limit]) throw new ImportLimitError(limit, limits[limit]);
}

/** Compressed bytes inflated at a time: deflate's ratio caps one slice's output near 16 MiB. */
const SLICE = 16 * 1024;
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

const malformed = (why: string) =>
  new TorvelError("invalid_input", `Not a readable .xlsx workbook: ${why}`);

/**
 * Checks an .xlsx (a zip) against the limits before any reader unzips it: the file size, the
 * number of parts, and the bytes every part inflates to. Sizes a zip declares can lie, so each
 * part is inflated here with a running count that stops at the limit; nothing is kept.
 */
export function checkXlsxArchive(bytes: Uint8Array, limits: Limits = IMPORT_LIMITS): void {
  within("fileBytes", bytes.length, limits);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--)
    if (view.getUint32(i, true) === EOCD) {
      end = i;
      break;
    }
  if (end < 0) throw malformed("no zip directory");
  const entries = view.getUint16(end + 10, true);
  within("zipEntries", entries, limits);
  let at = view.getUint32(end + 16, true);
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== CENTRAL)
      throw malformed("a broken zip directory");
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    at += 46 + nameLength + extra;
    if (local + 30 > bytes.length || view.getUint32(local, true) !== LOCAL)
      throw malformed("a broken zip entry");
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, Math.min(bytes.length, start + compressed));
    if (method === 0) {
      total += data.length;
      within("uncompressedBytes", total, limits);
    } else if (method === 8) {
      const inflate = new Inflate((chunk) => {
        total += chunk.length;
        within("uncompressedBytes", total, limits);
      });
      // Pushed in slices so a bomb is stopped after one slice past the limit, not at its end.
      for (let i = 0; i < data.length; i += SLICE)
        inflate.push(data.subarray(i, i + SLICE), i + SLICE >= data.length);
    } else throw malformed(`compression method ${method}`);
  }
}

/** A grid read from a sheet, checked against the row and column limits. */
export function checkGrid(grid: readonly (readonly unknown[])[], limits: Limits = IMPORT_LIMITS) {
  within("rows", grid.length, limits);
  for (const row of grid) within("columns", row.length, limits);
}
