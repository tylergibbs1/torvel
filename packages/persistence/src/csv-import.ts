import {
  type Distribution,
  EmpiricalDistribution,
  type ReplicationResult,
  type TimeUnit,
  TorvelError,
  type ValidationIssue,
} from "@torvel/contracts";
import { type CsvCell, formatCsv, parseCsv } from "@torvel/model";

interface Table {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

function table(text: string): Table {
  const [header, ...rows] = parseCsv(text);
  if (header === undefined) throw new TorvelError("invalid_input", "CSV is empty");
  return { header: header.map((h) => h.trim().toLowerCase()), rows };
}

function column(t: Table, name: string, required: true): number;
function column(t: Table, name: string, required: false): number | null;
function column(t: Table, name: string, required: boolean): number | null {
  const i = t.header.indexOf(name.toLowerCase());
  if (i >= 0) return i;
  if (required) {
    throw new TorvelError(
      "invalid_input",
      `CSV needs a "${name}" column; found: ${t.header.join(", ") || "(none)"}`,
    );
  }
  return null;
}

class RowErrors {
  readonly issues: ValidationIssue[] = [];
  add(row: number, col: string, message: string): void {
    if (this.issues.length < 50) {
      this.issues.push({
        severity: "error",
        code: "schema",
        message: `Row ${row}, ${col}: ${message}`,
        path: [row, col],
      });
    }
  }
  throwIfAny(what: string): void {
    if (this.issues.length > 0) {
      throw new TorvelError("invalid_input", `${what}: ${this.issues.length} bad cell(s)`, [
        ...this.issues,
      ]);
    }
  }
}

function number(cell: string | undefined): number | null {
  if (cell === undefined || cell.trim() === "") return null;
  const n = Number(cell.trim());
  return Number.isFinite(n) ? n : null;
}

/**
 * Empirical distribution from a CSV with a `value` column (non-negative, in
 * `unit`) and an optional positive `weight` column.
 */
export function importEmpiricalCsv(
  text: string,
  options: { unit: TimeUnit; valueColumn?: string; weightColumn?: string },
): Distribution {
  const t = table(text);
  const vi = column(t, options.valueColumn ?? "value", true);
  const wi = column(t, options.weightColumn ?? "weight", false);
  const errors = new RowErrors();
  const values: number[] = [];
  const weights: number[] = [];
  t.rows.forEach((r, k) => {
    const rowNo = k + 2;
    const v = number(r[vi]);
    if (v === null || v < 0) errors.add(rowNo, "value", "must be a non-negative number");
    else values.push(v);
    if (wi !== null) {
      const w = number(r[wi]);
      if (w === null || w <= 0) errors.add(rowNo, "weight", "must be a positive number");
      else weights.push(w);
    }
  });
  errors.throwIfAny("Empirical data");
  const parsed = EmpiricalDistribution.safeParse({
    kind: "empirical",
    values,
    unit: options.unit,
    ...(wi === null ? {} : { weights }),
  });
  if (!parsed.success) {
    throw new TorvelError("invalid_input", `Empirical data: ${parsed.error.issues[0]?.message}`);
  }
  return parsed.data;
}

export interface ArrivalSchedule {
  readonly unit: TimeUnit;
  /** Arrival times from the start of the run, non-decreasing. */
  readonly arrivals: readonly { readonly time: number; readonly quantity: number }[];
}

/** Arrival schedule from a CSV with a `time` column and optional integer `quantity` column. */
export function importArrivalScheduleCsv(
  text: string,
  options: { unit: TimeUnit },
): ArrivalSchedule {
  const t = table(text);
  const ti = column(t, "time", true);
  const qi = column(t, "quantity", false);
  const errors = new RowErrors();
  const arrivals: { time: number; quantity: number }[] = [];
  let last = 0;
  t.rows.forEach((r, k) => {
    const rowNo = k + 2;
    const time = number(r[ti]);
    const q = qi === null ? 1 : number(r[qi]);
    if (time === null || time < 0) errors.add(rowNo, "time", "must be a non-negative number");
    else if (time < last) errors.add(rowNo, "time", "times must not decrease");
    if (q === null || !Number.isInteger(q) || q < 1)
      errors.add(rowNo, "quantity", "must be a positive integer");
    if (time !== null && time >= last && q !== null && Number.isInteger(q) && q >= 1) {
      arrivals.push({ time, quantity: q });
      last = time;
    }
  });
  errors.throwIfAny("Arrival schedule");
  if (arrivals.length === 0) throw new TorvelError("invalid_input", "Arrival schedule is empty");
  return { unit: options.unit, arrivals };
}

/**
 * Empirical interarrival distribution from a schedule: the gaps between
 * consecutive arrivals (a quantity of k contributes k-1 zero gaps). Order and
 * time-of-day effects are not preserved.
 */
export function interarrivalFromSchedule(schedule: ArrivalSchedule): Distribution {
  const gaps: number[] = [];
  let previous: number | null = null;
  for (const a of schedule.arrivals) {
    if (previous !== null) gaps.push(a.time - previous);
    for (let i = 1; i < a.quantity; i++) gaps.push(0);
    previous = a.time;
  }
  if (gaps.length === 0 || gaps.every((g) => g === 0)) {
    throw new TorvelError(
      "invalid_input",
      "An interarrival distribution needs at least two arrivals at different times",
    );
  }
  return { kind: "empirical", values: gaps, unit: schedule.unit };
}

/** One row per replication with the headline system metrics. */
export function replicationsCsv(results: readonly ReplicationResult[]): string {
  const rows: CsvCell[][] = [
    [
      "replication",
      "seed",
      "status",
      "arrivals",
      "completions",
      "scrapped",
      "dropped",
      "throughput_per_hour",
      "wip_mean",
      "queue_wait_mean_s",
      "event_count",
    ],
  ];
  for (const r of results) {
    rows.push([
      r.replication,
      r.seed,
      r.status,
      r.system.arrivals,
      r.system.completions,
      r.system.scrapped,
      r.system.dropped,
      r.system.throughputPerHour,
      r.system.wip.mean,
      r.system.queueWait?.mean ?? null,
      r.eventCount,
    ]);
  }
  return formatCsv(rows);
}
