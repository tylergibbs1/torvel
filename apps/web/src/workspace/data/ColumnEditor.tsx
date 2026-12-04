import type { Column, ColumnType, Table } from "@torvel/contracts";
import { Button, Field, Icon, Input, Popover, Pressable, Select, UnitSelect } from "@torvel/ui";
import { useState } from "react";
import { COLUMN_TYPES, columnTypeLabel } from "../../data/column-types.ts";
import { TIME_UNITS } from "../../data/distribution.ts";
import { columnName, removeColumn, setColumn, type TableEdit } from "../../data/tables.ts";
import { t } from "../../locales/t.ts";

/** A column's header: its name, which opens the column's settings (name, type, unit, choices). */
export function ColumnEditor({
  table,
  col,
  commit,
}: {
  table: Table;
  col: number;
  commit: (edit: TableEdit, label: string) => boolean;
}) {
  const column = table.columns[col] as Column;
  const change = (next: Column) => commit(setColumn(table, col, next), t("table.undoColumn"));
  return (
    <Popover
      align="start"
      className="w-64"
      trigger={
        <Pressable
          variant="bare"
          aria-label={t("table.editColumn", { name: column.name })}
          data-handle={`table:column:${column.name}`}
          className="max-w-full justify-start font-medium text-foreground hover:underline"
        >
          <span className="truncate">{column.name}</span>
        </Pressable>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t("table.columnName")}>
          <NameInput column={column} onChange={change} />
        </Field>
        <Field label={t("table.columnType")}>
          <Select<ColumnType>
            aria-label={t("table.columnType")}
            value={column.type}
            items={COLUMN_TYPES.map((type) => ({ value: type, label: columnTypeLabel(type) }))}
            onValueChange={(type) => change(retyped(column, type))}
          />
        </Field>
        {column.type === "duration" && (
          <Field label={t("table.columnUnit")}>
            <UnitSelect
              aria-label={t("table.columnUnit")}
              value={column.unit}
              units={TIME_UNITS}
              onValueChange={(unit) => change({ ...column, unit })}
            />
          </Field>
        )}
        {column.type === "enum" && (
          <Field label={t("table.columnChoices")} hint={t("table.columnChoicesHelp")}>
            <ChoicesInput column={column} onChange={change} />
          </Field>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          disabledReason={table.columns.length <= 1 ? t("table.lastColumn") : undefined}
          onClick={() => commit(removeColumn(table, col), t("table.undoRemoveColumn"))}
        >
          <Icon name="trash" />
          {t("table.removeColumn")}
        </Button>
      </div>
    </Popover>
  );
}

/** The column as `type`, keeping its name; a choice column starts from the values it holds. */
function retyped(column: Column, type: ColumnType): Column {
  const { name } = column;
  switch (type) {
    case "duration":
      return { name, type, unit: column.type === "duration" ? column.unit : "min" };
    case "enum":
      return { name, type, values: column.type === "enum" ? column.values : ["a", "b"] };
    default:
      return { name, type };
  }
}

function NameInput({ column, onChange }: { column: Column; onChange: (c: Column) => boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft === null ? column.name : columnName(draft);
  const finish = () => {
    if (draft !== null && name !== null && name !== column.name && !onChange({ ...column, name }))
      return;
    setDraft(null);
  };
  return (
    <Input
      value={draft ?? column.name}
      aria-invalid={name === null}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

function ChoicesInput({
  column,
  onChange,
}: {
  column: Extract<Column, { type: "enum" }>;
  onChange: (c: Column) => boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const values = (draft ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v !== "");
  const finish = () => {
    if (
      draft !== null &&
      values.length > 0 &&
      !onChange({ ...column, values: [...new Set(values)] })
    )
      return;
    setDraft(null);
  };
  return (
    <Input
      value={draft ?? column.values.join(", ")}
      aria-invalid={draft !== null && values.length === 0}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}
