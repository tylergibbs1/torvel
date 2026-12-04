import type { Column, ColumnType } from "@torvel/contracts";
import { t } from "../locales/t.ts";

/** Column types in the order the editor offers them. */
export const COLUMN_TYPES: readonly ColumnType[] = [
  "number",
  "duration",
  "string",
  "enum",
  "object",
];

export function columnTypeLabel(type: ColumnType): string {
  switch (type) {
    case "number":
      return t("table.type.number");
    case "duration":
      return t("table.type.duration");
    case "string":
      return t("table.type.string");
    case "enum":
      return t("table.type.enum");
    case "object":
      return t("table.type.object");
  }
}

/** What a column header shows under its name: the type, with its unit or choices. */
export function columnDetail(column: Column): string {
  switch (column.type) {
    case "number":
      return column.unit === undefined
        ? columnTypeLabel("number")
        : t("table.typeWithUnit", { type: columnTypeLabel("number"), unit: column.unit });
    case "duration":
      return t("table.typeWithUnit", { type: columnTypeLabel("duration"), unit: column.unit });
    case "enum":
      return t("table.choices", { count: column.values.length });
    default:
      return columnTypeLabel(column.type);
  }
}
