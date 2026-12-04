import { createHash } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Cell, Column, type Project, TorvelError } from "@torvel/contracts";
import { parseCsv } from "@torvel/model";
import { z } from "zod";
import { writeFilesAtomic } from "./atomic-write.ts";
import { readTextFile } from "./json-file.ts";

// Model tables on disk: each table's rows live in tables/<id>.csv next to project.json, which
// keeps the table's columns, the file name and the SHA-256 of the file's bytes. In memory a
// table always holds its rows, so the model hash covers the data whichever way it was stored.

const TABLES_DIR = "tables";

/** How project.json refers to a table's rows. */
const TableFileRef = z
  .object({
    file: z.string().regex(/^tables\/[a-z][a-z0-9_]*\.csv$/),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .loose();

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

function cellText(cell: Cell): string {
  const text = String(cell);
  return text === "" || /[",\r\n]/.test(text) || text !== text.trim()
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

/**
 * A table's rows as CSV that reads back to exactly the same cells: a header of column names,
 * numbers as JavaScript writes them (which round-trip), text quoted when it needs to be and
 * never altered (no spreadsheet formula guard: this file is data, not an export).
 */
function tableFileText(
  columns: readonly { name: string }[],
  rows: readonly (readonly Cell[])[],
): string {
  const lines = [columns.map((c) => c.name), ...rows].map((r) => r.map(cellText).join(","));
  return `${lines.join("\n")}\n`;
}

function rowsFromText(text: string, columns: readonly Column[], file: string): Cell[][] {
  const [header, ...rows] = parseCsv(text);
  const names = columns.map((c) => c.name);
  if (header === undefined || header.join(",") !== names.join(","))
    throw new TorvelError(
      "malformed_file",
      `${file} must start with the header ${names.join(",")}; found ${header?.join(",") ?? "nothing"}`,
    );
  return rows.map((row, r) =>
    columns.map((c, i) => {
      const raw = row[i] ?? "";
      if (c.type !== "number" && c.type !== "duration") return raw;
      const n = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(n))
        throw new TorvelError(
          "malformed_file",
          `${file} row ${r + 2}, ${c.name}: "${raw}" is not a number`,
        );
      return n;
    }),
  );
}

export interface InlinedTables {
  readonly raw: unknown;
  /** Tables whose file no longer matches the hash project.json recorded (edited outside). */
  readonly changedOnDisk: readonly string[];
}

/**
 * Reads the rows of every table project.json stores in a file into the raw project, so it parses
 * like a project with inline rows. A table whose file was edited since the last save is read as
 * it is now and named in `changedOnDisk`; the next save records its new hash.
 */
export async function inlineTableFiles(rawProject: unknown, dir: string): Promise<InlinedTables> {
  const model = (rawProject as { model?: { tables?: unknown } } | null)?.model;
  if (!Array.isArray(model?.tables)) return { raw: rawProject, changedOnDisk: [] };
  const changedOnDisk: string[] = [];
  const tables = await Promise.all(
    model.tables.map(async (t: unknown) => {
      const ref = TableFileRef.safeParse(t);
      if (!ref.success) return t;
      const { file, sha256: recorded, ...table } = ref.data;
      const path = join(dir, file);
      const text = await readTextFile(path);
      if (text === null)
        throw new TorvelError(
          "malformed_file",
          `${path} is missing; project.json reads its rows from it`,
        );
      const columns = z.array(Column).safeParse((table as { columns?: unknown }).columns);
      if (!columns.success) return t;
      if (sha256(text) !== recorded) changedOnDisk.push(String((table as { id?: unknown }).id));
      return { ...table, rows: rowsFromText(text, columns.data, path) };
    }),
  );
  return { raw: { ...(rawProject as object), model: { ...model, tables } }, changedOnDisk };
}

/** The project as project.json stores it (rows moved out) and the table files to write. */
export function splitTableFiles(project: Project): {
  readonly stored: unknown;
  readonly files: readonly { readonly name: string; readonly data: string }[];
} {
  const tables = project.model.tables;
  if (tables === undefined) return { stored: project, files: [] };
  const files = tables.map((t) => ({
    name: `${t.id}.csv`,
    data: tableFileText(t.columns, t.rows),
  }));
  const stored = tables.map(({ rows: _rows, ...t }, i) => ({
    ...t,
    file: `${TABLES_DIR}/${t.id}.csv`,
    sha256: sha256((files[i] as { data: string }).data),
  }));
  return { stored: { ...project, model: { ...project.model, tables: stored } }, files };
}

/**
 * Writes the table files whose bytes changed. Called before project.json is written, so
 * project.json never names a file that is not there yet; returns the CSV files no table uses,
 * which the caller removes after project.json is written.
 */
export async function writeTableFiles(
  dir: string,
  files: readonly { readonly name: string; readonly data: string }[],
): Promise<string[]> {
  const tablesDir = join(dir, TABLES_DIR);
  const existing = await readdir(tablesDir).catch(() => [] as string[]);
  if (files.length === 0 && existing.length === 0) return [];
  await mkdir(tablesDir, { recursive: true });
  const changed = (
    await Promise.all(
      files.map(async (f) => ((await readTextFile(join(tablesDir, f.name))) === f.data ? null : f)),
    )
  ).filter((f) => f !== null);
  if (changed.length > 0) await writeFilesAtomic(tablesDir, changed);
  const keep = new Set(files.map((f) => f.name));
  return existing
    .filter((name) => name.endsWith(".csv") && !keep.has(name))
    .map((name) => join(tablesDir, name));
}

export const removeFiles = (paths: readonly string[]) =>
  Promise.all(paths.map((p) => rm(p, { force: true })));
