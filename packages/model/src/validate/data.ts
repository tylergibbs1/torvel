import {
  type Column,
  type ColumnType,
  type Model,
  MS_PER_TIME_UNIT,
  type ObjectOfKind,
  type Table,
  type TableArrivals,
  type ValidationIssue,
} from "@torvel/contracts";
import { error } from "../issues.ts";
import { durationTicks } from "../ticks.ts";
import { type FamilyCheck, type FamilyDurations, label } from "./shared.ts";

// Checks of the data family (packages/contracts/src/objects/data.ts).

export const DATA_DURATIONS: FamilyDurations<"data"> = {
  tableSource: (o) => {
    const repeat = o.arrivals.kind === "rate" ? o.arrivals.repeat : undefined;
    if (repeat === undefined) return [];
    const ticks = durationTicks(repeat);
    return [
      { field: "arrivals.repeat", ticks: ticks === null ? null : { kind: "constant", ticks } },
    ];
  },
};

/** Attribute types each column type can fill (a duration column gives its number). */
const FILLS: Record<ColumnType, "number" | "string"> = {
  number: "number",
  duration: "number",
  string: "string",
  enum: "string",
  object: "string",
};

type TableSource = ObjectOfKind<"tableSource">;

function arrivalIssues(model: Model, o: TableSource, index: number): ValidationIssue[] {
  const a: TableArrivals = o.arrivals;
  const path = (...p: (string | number)[]) => ["model", "objects", index, "arrivals", ...p];
  const fail = (code: ValidationIssue["code"], msg: string, at: (string | number)[]) =>
    error(code, `${label(o)} ${msg}`, { objectId: o.id, path: path(...at) });
  const table = model.tables?.find((t) => t.id === a.table);
  if (table === undefined)
    return [
      fail("unknown_reference", `reads table "${a.table}", which the model does not have`, [
        "table",
      ]),
    ];

  const column = (name: string, field: string, want: ColumnType): number | ValidationIssue => {
    const i = table.columns.findIndex((c) => c.name === name);
    if (i < 0)
      return fail(
        "unknown_reference",
        `reads column "${name}", which table "${table.id}" does not have`,
        [field],
      );
    const type = (table.columns[i] as Column).type;
    return type === want
      ? i
      : fail("invalid_arrivals", `${field} column "${name}" is ${type}; it needs ${want}`, [field]);
  };
  const cells = (i: number) => table.rows.map((r) => r[i] as number);

  if (a.kind === "trace") {
    const issues: ValidationIssue[] = [];
    const at = column(a.at, "at", "duration");
    if (typeof at !== "number") issues.push(at);
    else {
      const times = cells(at);
      const back = times.findIndex((t, r) => r > 0 && t < (times[r - 1] as number));
      if (back >= 0)
        issues.push(
          fail(
            "invalid_arrivals",
            `row ${back + 1} arrives before row ${back}; sort the table by "${a.at}"`,
            ["at"],
          ),
        );
      if (table.rows.length === 0)
        issues.push(
          fail("invalid_arrivals", `reads table "${table.id}", which has no rows`, ["table"]),
        );
    }
    const attrs = model.entityTypes.find((t) => t.id === o.entityType)?.attributes ?? {};
    a.assign.forEach((s, k) => {
      const def = attrs[s.attribute];
      const col = table.columns.find((c) => c.name === s.column);
      if (def === undefined)
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} assigns "${s.attribute}", which entity type "${o.entityType}" does not define`,
            { objectId: o.id, path: path("assign", k, "attribute") },
          ),
        );
      else if (col === undefined)
        issues.push(
          fail(
            "unknown_reference",
            `reads column "${s.column}", which table "${table.id}" does not have`,
            ["assign", k, "column"],
          ),
        );
      else if (FILLS[col.type] !== def.type)
        issues.push(
          error(
            "attribute_mismatch",
            `${label(o)} fills ${def.type} attribute "${s.attribute}" from ${col.type} column "${s.column}"`,
            { objectId: o.id, path: path("assign", k, "column") },
          ),
        );
    });
    return issues;
  }

  const from = column(a.from, "from", "duration");
  const rate = column(a.rate, "rate", "number");
  const bad = [from, rate].filter((x): x is ValidationIssue => typeof x !== "number");
  if (typeof from !== "number" || typeof rate !== "number") return bad;
  return rateIssues(table, cells(from), cells(rate), a, fail);
}

function rateIssues(
  table: Table,
  starts: readonly number[],
  rates: readonly number[],
  a: Extract<TableArrivals, { kind: "rate" }>,
  fail: (code: ValidationIssue["code"], msg: string, at: (string | number)[]) => ValidationIssue,
): ValidationIssue[] {
  if (table.rows.length === 0)
    return [fail("invalid_arrivals", `reads table "${table.id}", which has no rows`, ["table"])];
  const issues: ValidationIssue[] = [];
  if (starts[0] !== 0)
    issues.push(
      fail("invalid_arrivals", `the first period starts at ${starts[0]}; it must start at 0`, [
        "from",
      ]),
    );
  const back = starts.findIndex((t, r) => r > 0 && t <= (starts[r - 1] as number));
  if (back >= 0)
    issues.push(
      fail(
        "invalid_arrivals",
        `row ${back + 1} does not start after row ${back}; periods must be in increasing order`,
        ["from"],
      ),
    );
  const negative = rates.findIndex((r) => r < 0);
  if (negative >= 0)
    issues.push(fail("invalid_arrivals", `row ${negative + 1} has a negative rate`, ["rate"]));
  if (!rates.some((r) => r > 0))
    issues.push(fail("invalid_arrivals", "never has a rate above 0, so nothing arrives", ["rate"]));
  if (a.repeat !== undefined) {
    const column = table.columns.find((c) => c.name === a.from);
    const last =
      (starts.at(-1) ?? 0) * (column?.type === "duration" ? MS_PER_TIME_UNIT[column.unit] : 1);
    const cycle = durationTicks(a.repeat);
    if (cycle !== null && cycle <= last)
      issues.push(
        fail("invalid_arrivals", "repeats before its last period starts; make repeat longer", [
          "repeat",
        ]),
      );
  }
  return issues;
}

const tableSourceIssues: FamilyCheck = (model) =>
  model.objects.flatMap((o, i) => (o.kind === "tableSource" ? arrivalIssues(model, o, i) : []));

export const DATA_CHECKS: readonly FamilyCheck[] = [tableSourceIssues];
