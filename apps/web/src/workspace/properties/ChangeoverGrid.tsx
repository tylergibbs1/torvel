import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  UnitSelect,
} from "@torvel/ui";
import {
  gridSetup,
  pastedCells,
  pasteInto,
  type SetupGrid,
  setupGrid,
  withUnit,
} from "../../data/changeovers.ts";
import { TIME_UNITS } from "../../data/distribution.ts";
import type { EntityTypeRef, Setup } from "../../data/types.ts";
import { trimmed } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import { TimeCell } from "./TimeCell.tsx";

/**
 * Changeover times as a type × type table in one unit: rows are the type the station ran
 * last, columns the next type. A block pasted from a spreadsheet fills cells from the one
 * it lands in; an empty cell uses "Other changes".
 */
export function ChangeoverGrid({
  value,
  onChange,
  types,
  handle,
}: {
  value: Setup;
  onChange: (next: Setup) => void;
  types: readonly EntityTypeRef[];
  handle: string;
}) {
  const ids = types.map((x) => x.id);
  const grid = setupGrid(value, ids);
  const commit = (next: SetupGrid) => onChange(gridSetup(next, ids));
  const setCell = (i: number, j: number, v: number | null) =>
    commit({
      ...grid,
      cells: grid.cells.map((r, a) => r.map((c, b) => (a === i && b === j ? v : c))),
    });
  const placeholder = grid.otherwise === null ? "0" : trimmed(grid.otherwise);

  return (
    <div className="flex flex-col gap-2" data-handle={handle}>
      <Table className="w-auto text-12">
        <TableHeader>
          <TableRow className="border-0 hover:bg-transparent">
            <TableHead className="h-6 px-1">
              <span className="sr-only">{t("props.changeoverFrom")}</span>
            </TableHead>
            {types.map((to) => (
              <TableHead key={to.id} scope="col" className="h-6 max-w-20 truncate px-1">
                {to.name}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {types.map((from, i) => (
            <TableRow key={from.id} className="border-0 hover:bg-transparent">
              <TableHead scope="row" className="h-7 max-w-20 truncate px-1">
                {from.name}
              </TableHead>
              {types.map((to, j) => (
                <TableCell key={to.id} className="p-0.5">
                  <TimeCell
                    label={t("props.changeoverCell", { from: from.name, to: to.name })}
                    value={grid.cells[i]?.[j] ?? null}
                    placeholder={i === j ? "0" : placeholder}
                    onCommit={(v) => setCell(i, j, v)}
                    onPaste={(text) => commit(pasteInto(grid, pastedCells(text), i, j))}
                    handle={`${handle}:${from.id}>${to.id}`}
                  />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-12 text-muted-foreground">
          {t("props.setupOtherwise")}
        </span>
        <TimeCell
          label={t("props.setupOtherwise")}
          value={grid.otherwise}
          placeholder="0"
          onCommit={(otherwise) => commit({ ...grid, otherwise })}
          handle={`${handle}:otherwise`}
        />
        <UnitSelect
          aria-label={t("props.setupUnit")}
          value={grid.unit}
          units={TIME_UNITS}
          onValueChange={(unit) => commit(withUnit(grid, unit))}
        />
      </div>
    </div>
  );
}
