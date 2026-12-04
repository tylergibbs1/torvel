import { t } from "../locales/t.ts";
import { formatDistribution } from "./distribution.ts";
import { uiField } from "./server/mapping/shared.ts";
import type { ModelDocument } from "./types.ts";

/**
 * The value a block parameter has in the document now, as a scenario table shows it.
 * `parameter` is the path a scenario override names (model or editor field names both
 * resolve). Null when the document has no such block or field.
 *
 * Scenario overrides deliberately carry no copy of this value: a copy taken at load goes
 * stale as soon as the model is edited.
 */
export function parameterValue(
  doc: ModelDocument,
  object: string,
  parameter: string,
): string | null {
  const block = doc.blocks[object];
  if (!block) return null;
  const [head = "", ...rest] = parameter.split(".");
  let cur: unknown = (block as unknown as Record<string, unknown>)[uiField(block.kind, head)];
  for (const key of rest) {
    if (typeof cur !== "object" || cur === null) return null;
    cur = (cur as Record<string, unknown>)[key];
  }
  return show(cur);
}

function show(value: unknown): string | null {
  if (typeof value === "number" || typeof value === "string") return String(value);
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.kind === "finite" && typeof v.value === "number") return String(v.value);
  if (v.kind === "unbounded") return t("bounded.unlimited");
  if (v.mode === "interarrival") return show(v.time);
  if (v.mode === "rate" && typeof v.perHour === "number") return `${v.perHour}/h`;
  if (typeof v.unit === "string" && typeof v.kind === "string")
    return `${formatDistribution(value as Parameters<typeof formatDistribution>[0])} ${v.unit}`;
  if (typeof v.unit === "string" && typeof v.value === "number") return `${v.value} ${v.unit}`;
  return null;
}
