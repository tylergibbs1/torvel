import { type DiffModel, describeDiff, SemanticDiff } from "@torvel/commands";
import { formatCompare, formatRun } from "./metrics-format.ts";

const MAX_CELL = 48;

const isScalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);

function cell(v: unknown): string {
  const text = isScalar(v) ? String(v) : JSON.stringify(v);
  return text.length > MAX_CELL ? `${text.slice(0, MAX_CELL - 1)}…` : text;
}

function table(rows: readonly Record<string, unknown>[]): string {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const body = rows.map((r) => columns.map((c) => cell(r[c] ?? "")));
  const widths = columns.map((c, i) =>
    Math.max(c.length, ...body.map((r) => (r[i] as string).length)),
  );
  const line = (cells: readonly string[]) =>
    cells
      .map((c, i) => c.padEnd(widths[i] ?? 0))
      .join("  ")
      .trimEnd();
  return [line(columns), line(widths.map((w) => "-".repeat(w))), ...body.map(line)].join("\n");
}

const isRowArray = (v: unknown): v is Record<string, unknown>[] =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every((x) => typeof x === "object" && x !== null && !Array.isArray(x));

/** Human rendering of a command output: scalars as `key: value`, object lists as tables. */
export function formatHuman(output: unknown, model?: DiffModel): string {
  if (isScalar(output)) return String(output);
  if (isRowArray(output)) return table(output);
  if (typeof output !== "object" || output === null) return JSON.stringify(output, null, 2);
  const lines: string[] = [];
  const sections: string[] = [];
  for (const [key, v] of Object.entries(output)) {
    const diff = key === "diff" ? SemanticDiff.safeParse(v) : null;
    if (diff?.success) {
      const lines = describeDiff(diff.data, model);
      sections.push(`\n${key}:${lines.length === 0 ? " (none)" : `\n  ${lines.join("\n  ")}`}`);
    } else if (isRowArray(v)) sections.push(`\n${key}:\n${table(v)}`);
    else if (Array.isArray(v) && v.length === 0) lines.push(`${key}: (none)`);
    else if (key === "content" && typeof v === "string") sections.push(`\n${v}`);
    else lines.push(`${key}: ${cell(v)}`);
  }
  return [...lines, ...sections].join("\n");
}

/** Human rendering of a command output; run results and comparisons get unit-aware layouts. */
export function formatOutput(command: string, output: unknown, model?: DiffModel): string {
  const special =
    command === "results.get" || command === "run"
      ? formatRun(output)
      : command === "results.compare"
        ? formatCompare(output)
        : null;
  return special ?? formatHuman(output, model);
}
