import { readFile } from "node:fs/promises";
import {
  Cell,
  Column,
  Distribution,
  Project,
  type Table,
  TableId,
  TimeUnit,
  TorvelError,
  ValidationIssue,
} from "@torvel/contracts";
import { empiricalOf, FIT_FAMILIES, fitDistributions } from "@torvel/model";
import {
  ColumnMapping,
  exportTableCsv,
  importTableCsv,
  importTableXlsx,
  type ProjectFiles,
  writeFileAtomic,
} from "@torvel/persistence";
import { z } from "zod";
import { defineCommand, defineEdit, needsProject } from "../command.ts";
import { SemanticDiff } from "../diff.ts";
import type { Session } from "../session.ts";
import { currentFiles, ValidationSummary, validationSummary } from "./shared.ts";

// Model tables: import from CSV, export to CSV, and fit a distribution to a column.

const tablesOf = (files: ProjectFiles): readonly Table[] => files.project.model.tables ?? [];

function tableOf(session: Session, id: string): Table {
  const table = tablesOf(currentFiles(session)).find((t) => t.id === id);
  if (table === undefined)
    throw new TorvelError("not_found", `No table "${id}". model.inspect lists the model's tables.`);
  return table;
}

function withTable(files: ProjectFiles, table: Table, replace: boolean): ProjectFiles {
  const tables = tablesOf(files);
  const exists = tables.some((t) => t.id === table.id);
  if (exists && !replace)
    throw new TorvelError(
      "invalid_input",
      `Table "${table.id}" exists; pass replace: true to overwrite it`,
    );
  const next = exists ? tables.map((t) => (t.id === table.id ? table : t)) : [...tables, table];
  const project = Project.parse({
    ...files.project,
    model: { ...files.project.model, tables: next },
  });
  return { ...files, project };
}

const ImportReport = z
  .object({
    rows: z.number().int(),
    columns: z.array(Column),
    ignored: z.array(z.string()),
    preview: z.array(z.array(Cell)),
    issues: z.array(ValidationIssue),
  })
  .strict();

export const dataImportTable = defineEdit({
  name: "data.import_table",
  title: "Import table",
  use: "Use to bring a CSV or .xlsx sheet (arrival logs, rate profiles, times per product) into the model as a typed table that expressions and Table sources read.",
  destructive: true,
  description:
    'Reads a CSV file, or one sheet of an .xlsx workbook (`sheet`, the first by default), into model table `id`. `columns` maps headers to typed columns (number, string, duration with unit, enum, object); without it every header becomes a number or text column. dryRun: true checks every cell and returns the report without changing the model. A cell that does not fit its column fails the import with the list. Expressions read tables with lookup("table", "key column", key, "value column").',
  ui: { label: "Import Table", icon: "table" },
  input: {
    path: z.string().min(1),
    id: TableId,
    name: z.string().trim().min(1).max(120).optional(),
    columns: z.array(ColumnMapping).min(1).optional(),
    sheet: z
      .string()
      .min(1)
      .optional()
      .describe("Sheet name, for an .xlsx file; the first sheet when omitted."),
    dryRun: z.boolean().default(false),
    replace: z.boolean().default(false),
  },
  output: z
    .object({
      applied: z.boolean(),
      revision: z.number().int(),
      report: ImportReport,
      diff: SemanticDiff.optional(),
      validation: ValidationSummary.optional(),
    })
    .strict(),
  examples: [
    {
      title: "Check an arrival log first",
      input: {
        expectedRevision: 4,
        path: "./data/arrivals.csv",
        id: "arrivals",
        columns: [
          { from: "Arrival (s)", name: "at", type: "duration", unit: "s" },
          { from: "SKU", name: "sku", type: "string" },
        ],
        dryRun: true,
      },
    },
  ],
  handler: async (input, { session, actor, commit }) => {
    const path = session.resolvePath(actor, input.path);
    const bytes = await readFile(path).catch(() => {
      throw new TorvelError("not_found", `Cannot read ${path}`);
    });
    const target = { id: input.id, name: input.name ?? input.id };
    const workbook = path.toLowerCase().endsWith(".xlsx");
    if (!workbook && input.sheet !== undefined)
      throw new TorvelError("invalid_input", "sheet applies to an .xlsx file only");
    const { table, report } = workbook
      ? await importTableXlsx(bytes, target, input.columns, input.sheet)
      : importTableCsv(bytes.toString("utf8"), target, input.columns);
    if (input.dryRun) return { applied: false, revision: session.revision, report };
    if (table === null)
      throw new TorvelError(
        "invalid_input",
        `${report.issues.length} cell(s) do not fit their columns; run with dryRun: true to see them`,
        [...report.issues],
      );
    const next = withTable(currentFiles(session), table, input.replace);
    return { applied: true, ...commit(next), report, validation: validationSummary(next) };
  },
});

export const dataExportTable = defineCommand({
  name: "data.export_table",
  title: "Export table",
  use: "Use to hand a model table to a spreadsheet or another tool as CSV.",
  description:
    "Returns model table `id` as CSV (a header of column names, then the rows; durations in their column's unit). With path, also writes the file.",
  scope: "export",
  effects: { destructive: true, idempotent: true, openWorld: true },
  ui: { label: "Export Table", icon: "table" },
  enabled: needsProject,
  input: { id: TableId, path: z.string().min(1).optional() },
  output: z
    .object({ csv: z.string(), rows: z.number().int(), path: z.string().nullable() })
    .strict(),
  examples: [{ title: "Write a table", input: { id: "arrivals", path: "./arrivals.csv" } }],
  handler: async (input, { session, actor }) => {
    const table = tableOf(session, input.id);
    const csv = exportTableCsv(table);
    let path: string | null = null;
    if (input.path !== undefined) {
      path = session.resolvePath(actor, input.path);
      await writeFileAtomic(path, csv);
    }
    return { csv, rows: table.rows.length, path };
  },
});

export const dataFitDistribution = defineCommand({
  name: "data.fit_distribution",
  title: "Fit distribution",
  use: "Use when a table column holds measured times and the model needs a distribution for them.",
  description:
    "Fits exponential, lognormal, Erlang and uniform distributions to a number or duration column by maximum likelihood and ranks them by the Kolmogorov-Smirnov statistic D, smallest first (Law, Simulation Modeling and Analysis, 2015, ch. 6). Set the winner with model.apply set_parameter; look at more than D for small samples.",
  scope: "read",
  ui: { label: "Fit Distribution", icon: "chart-bars" },
  enabled: needsProject,
  input: {
    table: TableId,
    column: z.string().min(1),
    unit: TimeUnit.optional().describe(
      "Unit of a number column's values; a duration column has its own.",
    ),
    families: z.array(z.enum(FIT_FAMILIES)).min(1).optional(),
  },
  output: z
    .object({
      n: z.number().int(),
      fits: z.array(
        z
          .object({
            family: z.enum(FIT_FAMILIES),
            distribution: Distribution,
            ks: z.number(),
            logLikelihood: z.number(),
          })
          .strict(),
      ),
      unfitted: z.array(z.object({ family: z.enum(FIT_FAMILIES), reason: z.string() }).strict()),
      empirical: Distribution.describe(
        "The data itself as an empirical distribution (each distinct value, weighted by its count): use it when no family fits.",
      ),
      method: z.string(),
    })
    .strict(),
  examples: [
    { title: "Cycle times", input: { table: "cutting_times", column: "seconds", unit: "s" } },
  ],
  handler: (input, { session }) => {
    const table = tableOf(session, input.table);
    const i = table.columns.findIndex((c) => c.name === input.column);
    const column = table.columns[i];
    if (column === undefined)
      throw new TorvelError("invalid_input", `Table "${table.id}" has no column "${input.column}"`);
    if (column.type !== "number" && column.type !== "duration")
      throw new TorvelError(
        "invalid_input",
        `Column "${column.name}" is ${column.type}; fitting needs numbers`,
      );
    const unit = column.type === "duration" ? column.unit : (input.unit ?? "s");
    const values = table.rows.map((r) => r[i] as number);
    if (values.length < 2)
      throw new TorvelError(
        "invalid_input",
        `Column "${column.name}" has ${values.length} value(s); fitting needs 2 or more`,
      );
    const { fits, unfitted } = fitDistributions(values, unit, input.families);
    return {
      n: values.length,
      fits,
      unfitted,
      empirical: empiricalOf(values, unit),
      method:
        "Maximum likelihood (Law 2015, §6.5; Erlang shape from the gamma MLE, rounded to the likelier integer; triangular end points widened one sample spacing past the extremes, mode by maximum likelihood, Kotz and van Dorp 2004, §1.6); ranked by the Kolmogorov-Smirnov D (§6.6.2).",
    };
  },
});
