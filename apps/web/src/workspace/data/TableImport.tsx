import type { ColumnType, Table as ModelTable } from "@torvel/contracts";
import type { ColumnMapping } from "@torvel/model";
import {
  Button,
  FileButton,
  Icon,
  Select,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  UnitSelect,
  Working,
} from "@torvel/ui";
import { useState } from "react";
import { COLUMN_TYPES, columnTypeLabel } from "../../data/column-types.ts";
import { TIME_UNITS } from "../../data/distribution.ts";
import {
  guessMapping,
  importedInto,
  previewImport,
  readTableFile,
  retype,
  type SourceSheet,
  TABLE_FILE_TYPES,
} from "../../data/table-import.ts";
import { t } from "../../locales/t.ts";

type Step =
  | { readonly kind: "pick" }
  | { readonly kind: "reading"; readonly file: string }
  | { readonly kind: "failed"; readonly file: string; readonly reason: string }
  | {
      readonly kind: "preview";
      readonly file: string;
      readonly sheets: readonly SourceSheet[];
      readonly sheet: number;
      /** Every source column with its mapping; unticked ones are left out. */
      readonly columns: readonly { readonly use: boolean; readonly mapping: ColumnMapping }[];
    };

/**
 * Import into a table: pick a CSV or .xlsx file, choose each column's type, read the dry-run
 * report (rows, cells that do not fit, the first rows as stored), then replace the table's
 * columns and rows in one undo step. `onDone(null)` goes back without changing anything.
 */
export function TableImport({
  table,
  onDone,
}: {
  table: ModelTable;
  onDone: (imported: ModelTable | null) => void;
}) {
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const open = async (file: File) => {
    setStep({ kind: "reading", file: file.name });
    try {
      const sheets = await readTableFile(file);
      const first = sheets.findIndex((s) => s.grid.length > 0);
      if (first < 0) throw new Error(t("table.importEmpty"));
      setStep(previewOf(file.name, sheets, first, table));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setStep({ kind: "failed", file: file.name, reason });
    }
  };
  const picker = (label: string, variant: "primary" | "secondary") => (
    <FileButton
      variant={variant}
      size="md"
      accept={TABLE_FILE_TYPES}
      data-handle="table:import:pick"
      onFile={(f) => void open(f)}
    >
      <Icon name="file" />
      {label}
    </FileButton>
  );
  const back = (
    <Button variant="ghost" size="md" data-handle="table:import:back" onClick={() => onDone(null)}>
      <Icon name="chevron-left" />
      {t("table.importBack")}
    </Button>
  );

  return (
    <div className="flex flex-col gap-3 p-4" data-handle="table:import">
      <h3 className="text-13 font-medium">{t("table.importTitle", { name: table.name })}</h3>
      {step.kind === "pick" && (
        <>
          <p className="text-12 text-muted-foreground">{t("table.importIntro")}</p>
          <div className="flex gap-2">
            {picker(t("table.importChoose"), "primary")}
            {back}
          </div>
        </>
      )}
      {step.kind === "reading" && (
        <p className="flex items-center gap-2 text-12 text-muted-foreground" role="status">
          <Working label={t("table.importReading", { file: step.file })} />
          {t("table.importReading", { file: step.file })}
        </p>
      )}
      {step.kind === "failed" && (
        <>
          <p className="text-12 text-danger" role="alert">
            {t("table.importFailed", { file: step.file, reason: step.reason })}
          </p>
          <div className="flex gap-2">
            {picker(t("table.importChooseAnother"), "primary")}
            {back}
          </div>
        </>
      )}
      {step.kind === "preview" && (
        <Preview
          step={step}
          table={table}
          onChange={setStep}
          picker={picker(t("table.importChooseAnother"), "secondary")}
          back={back}
          onImport={(imported) => onDone(importedInto(table, imported))}
        />
      )}
    </div>
  );
}

function previewOf(
  file: string,
  sheets: readonly SourceSheet[],
  sheet: number,
  table: ModelTable,
): Step {
  const source = sheets[sheet] as SourceSheet;
  return {
    kind: "preview",
    file,
    sheets,
    sheet,
    columns: guessMapping(source, table).map((mapping) => ({ use: true, mapping })),
  };
}

function Preview({
  step,
  table,
  onChange,
  picker,
  back,
  onImport,
}: {
  step: Extract<Step, { kind: "preview" }>;
  table: ModelTable;
  onChange: (step: Step) => void;
  picker: React.ReactNode;
  back: React.ReactNode;
  onImport: (imported: ModelTable) => void;
}) {
  const source = step.sheets[step.sheet] as SourceSheet;
  const used = step.columns.filter((c) => c.use).map((c) => c.mapping);
  const dry = used.length > 0 ? previewImport(source, table, used) : null;
  const setColumn = (i: number, next: { use: boolean; mapping: ColumnMapping }) =>
    onChange({ ...step, columns: step.columns.map((c, j) => (j === i ? next : c)) });
  const blocked =
    dry === null
      ? t("table.importNoColumns")
      : dry.table === null
        ? t("table.importHasProblems", { count: dry.report.issues.length })
        : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-12 text-muted-foreground">
        <Icon name="file" />
        <span className="truncate" data-handle="table:import:file">
          {step.file}
        </span>
        {step.sheets.length > 1 && (
          <Select<string>
            aria-label={t("table.importSheet")}
            value={String(step.sheet)}
            items={step.sheets.map((s, i) => ({ value: String(i), label: s.name }))}
            onValueChange={(v) => onChange(previewOf(step.file, step.sheets, Number(v), table))}
          />
        )}
      </div>

      <Table className="text-12">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10">{t("table.importUse")}</TableHead>
            <TableHead>{t("table.importFrom")}</TableHead>
            <TableHead>{t("table.columnName")}</TableHead>
            <TableHead>{t("table.columnType")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {step.columns.map(({ use, mapping }, i) => (
            <TableRow key={mapping.from} className="hover:bg-transparent">
              <TableCell className="p-1">
                <Switch
                  aria-label={t("table.importUseColumn", { column: mapping.from })}
                  checked={use}
                  onCheckedChange={(on) => setColumn(i, { use: on, mapping })}
                />
              </TableCell>
              <TableCell className="max-w-40 truncate p-1">{mapping.from}</TableCell>
              <TableCell className="p-1 font-medium">{mapping.name}</TableCell>
              <TableCell className="p-1">
                <span className="flex items-center gap-1">
                  <Select<ColumnType>
                    aria-label={t("table.importTypeOf", { column: mapping.from })}
                    value={mapping.type}
                    disabled={!use}
                    items={COLUMN_TYPES.map((type) => ({
                      value: type,
                      label: columnTypeLabel(type),
                    }))}
                    onValueChange={(type) =>
                      setColumn(i, { use, mapping: retype(source, mapping, type) })
                    }
                  />
                  {mapping.type === "duration" && (
                    <UnitSelect
                      aria-label={t("table.columnUnit")}
                      value={mapping.unit}
                      units={TIME_UNITS}
                      onValueChange={(unit) =>
                        setColumn(i, { use, mapping: retype(source, mapping, "duration", unit) })
                      }
                    />
                  )}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {dry !== null && (
        <>
          <p className="text-12 text-muted-foreground" data-handle="table:import:summary">
            {t("table.importSummary", { count: dry.report.rows })}
            {dry.report.ignored.length > 0 &&
              ` ${t("table.importIgnored", { columns: dry.report.ignored.join(", ") })}`}
          </p>
          {dry.report.issues.length > 0 ? (
            <ul
              className="flex max-h-32 flex-col gap-0.5 overflow-auto text-12 text-danger"
              data-handle="table:import:issues"
            >
              {dry.report.issues.map((issue) => (
                <li key={issue.message}>{issue.message}</li>
              ))}
            </ul>
          ) : (
            <PreviewRows
              columns={dry.report.columns.map((c) => c.name)}
              rows={dry.report.preview}
            />
          )}
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          size="md"
          data-handle="table:import:apply"
          disabledReason={blocked ?? undefined}
          onClick={() => dry?.table && onImport(dry.table)}
        >
          {t("table.importApply", { count: dry?.report.rows ?? 0 })}
        </Button>
        {picker}
        {back}
        <span className="text-12 text-faint">
          {t("table.importReplaces", { name: table.name })}
        </span>
      </div>
    </div>
  );
}

function PreviewRows({
  columns,
  rows,
}: {
  columns: readonly string[];
  rows: readonly (readonly (string | number)[])[];
}) {
  return (
    <div className="overflow-auto rounded-md edge" data-handle="table:import:preview">
      <Table className="text-12">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((c) => (
              <TableHead key={c}>{c}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: preview rows have no identity of their own.
            <TableRow key={r} className="hover:bg-transparent">
              {row.map((cell, c) => (
                <TableCell key={columns[c]} className="tnum">
                  {String(cell)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
