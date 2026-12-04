import type { Cell, Column, Table as ModelTable } from "@torvel/contracts";
import {
  Button,
  Icon,
  IconButton,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
} from "@torvel/ui";
import { useState } from "react";
import { columnDetail } from "../../data/column-types.ts";
import {
  cellText,
  parseCell,
  pasteAt,
  removeRows,
  setCell,
  type TableEdit,
} from "../../data/tables.ts";
import { t } from "../../locales/t.ts";
import { ColumnEditor } from "./ColumnEditor.tsx";

/** Rows on one page: enough to scan, few enough that 100,000 rows never render at once. */
const PAGE_ROWS = 100;

/** A model table as a grid of typed cells, a page at a time. */
export function TableGrid({
  table,
  commit,
  readOnly,
}: {
  table: ModelTable;
  commit: (edit: TableEdit, label: string) => boolean;
  /** Cells can be read and copied, nothing changed: no column menu, no row removal. */
  readOnly: boolean;
}) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(table.rows.length / PAGE_ROWS));
  const current = Math.min(page, pages - 1);
  const first = current * PAGE_ROWS;
  const rows = table.rows.slice(first, first + PAGE_ROWS);
  const numeric = (c: Column) => c.type === "number" || c.type === "duration";
  return (
    <div className="flex flex-col gap-2">
      <div className="max-h-[60vh] overflow-auto rounded-md edge">
        <Table className="w-auto text-12">
          <TableHeader className="sticky top-0 z-10 bg-surface-1">
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-12 px-2 text-right text-faint">
                <span className="sr-only">{t("table.rowNumber")}</span>
              </TableHead>
              {table.columns.map((column, col) => (
                <TableHead
                  key={column.name}
                  scope="col"
                  className={numeric(column) ? "h-auto py-1 text-right" : "h-auto py-1"}
                >
                  {readOnly ? (
                    <span className="block truncate text-foreground">{column.name}</span>
                  ) : (
                    <ColumnEditor table={table} col={col} commit={commit} />
                  )}
                  <span className="block truncate font-normal text-faint">
                    {columnDetail(column)}
                  </span>
                </TableHead>
              ))}
              {!readOnly && (
                <TableHead className="w-8">
                  <span className="sr-only">{t("table.rowActions")}</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={table.columns.length + (readOnly ? 1 : 2)}
                  className="h-24 text-center text-muted-foreground"
                  data-handle="table:empty"
                >
                  {t("table.empty")}
                </TableCell>
              </TableRow>
            )}
            {rows.map((row, i) => {
              const r = first + i;
              return (
                <TableRow key={r} data-reveal-scope className="hover:bg-transparent">
                  <TableCell className="px-2 text-right text-faint tnum">{r + 1}</TableCell>
                  {table.columns.map((column, col) => (
                    <TableCell key={column.name} className="p-0.5">
                      <GridCell
                        column={column}
                        value={row[col]}
                        label={t("table.cellAt", { row: r + 1, column: column.name })}
                        handle={`table:cell:${r}:${col}`}
                        readOnly={readOnly}
                        onCommit={(text) =>
                          commit(setCell(table, r, col, text), t("table.undoCell"))
                        }
                        onPaste={(text) =>
                          commit(pasteAt(table, text, r, col), t("table.undoPaste"))
                        }
                      />
                    </TableCell>
                  ))}
                  {!readOnly && (
                    <TableCell className="p-0.5">
                      <Tooltip content={t("table.removeRow", { row: r + 1 })}>
                        <IconButton
                          size="sm"
                          data-reveal
                          label={t("table.removeRow", { row: r + 1 })}
                          icon={<Icon name="trash" />}
                          onClick={() =>
                            commit(
                              { ok: true, table: removeRows(table, new Set([r])) },
                              t("table.undoRemoveRow"),
                            )
                          }
                        />
                      </Tooltip>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <div className="flex items-center gap-2 text-12 text-muted-foreground">
        <span className="flex-1 tnum" data-handle="table:count">
          {table.rows.length <= 1
            ? t("table.rowCount", { count: table.rows.length })
            : t("table.rowRange", {
                from: (first + 1).toLocaleString(),
                to: (first + rows.length).toLocaleString(),
                total: table.rows.length.toLocaleString(),
              })}
        </span>
        {/* Kept laid out on one page too, so the footer never changes height. */}
        <span
          className={pages > 1 ? "flex items-center gap-1" : "invisible flex items-center gap-1"}
        >
          <Button
            variant="ghost"
            size="sm"
            disabledReason={current === 0 ? t("table.firstPage") : undefined}
            onClick={() => setPage(current - 1)}
          >
            <Icon name="chevron-left" />
            {t("table.previousPage")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabledReason={current >= pages - 1 ? t("table.lastPage") : undefined}
            onClick={() => setPage(current + 1)}
          >
            {t("table.nextPage")}
            <Icon name="chevron-right" />
          </Button>
        </span>
      </div>
    </div>
  );
}

/**
 * One cell. The draft commits on blur or Enter (one undo step) and is checked as typed against
 * the column; Escape puts the stored value back. A paste of several cells goes to `onPaste`.
 */
function GridCell({
  column,
  value,
  label,
  handle,
  readOnly,
  onCommit,
  onPaste,
}: {
  column: Column;
  value: Cell | undefined;
  label: string;
  handle: string;
  readOnly: boolean;
  onCommit: (text: string) => boolean;
  onPaste: (text: string) => boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? cellText(value);
  const invalid = draft !== null && !parseCell(column, draft).ok;
  const numeric = column.type === "number" || column.type === "duration";
  const finish = () => {
    if (draft !== null && draft !== cellText(value) && !onCommit(draft)) return;
    setDraft(null);
  };
  return (
    <Input
      aria-label={label}
      aria-invalid={invalid}
      data-handle={handle}
      inputMode={numeric ? "decimal" : "text"}
      frameClassName={numeric ? "h-7 w-28" : "h-7 w-44"}
      className={numeric ? "px-1.5 text-right tnum" : "px-1.5"}
      value={text}
      readOnly={readOnly}
      onChange={(e) => setDraft(e.target.value)}
      // Typing replaces the cell, as in a spreadsheet; the arrow keys still place the caret.
      onFocus={(e) => e.currentTarget.select()}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
      onPaste={(e) => {
        const pasted = e.clipboardData.getData("text/plain");
        if (!/[\t\n]/.test(pasted.replace(/\r?\n$/, ""))) return;
        e.preventDefault();
        if (onPaste(pasted)) setDraft(null);
      }}
    />
  );
}
