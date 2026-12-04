import type {
  Duration,
  KindTable,
  Layout,
  Model,
  ModelObject,
  ObjectFamilyName,
  ObjectOfFamily,
  ValidationIssue,
} from "@torvel/contracts";
import type { TickDistribution } from "@torvel/engine";
import type { FlowGraph } from "../graph.ts";
import type { Travels } from "../space/index.ts";
import { durationTicks } from "../ticks.ts";

/**
 * A timed parameter converted to ticks; null when it cannot be represented, `computed` when an
 * expression gives it per entity (never assumed to be zero).
 */
export interface TimedField {
  readonly field: string;
  readonly ticks: TickDistribution | "computed" | null;
}

/**
 * A time that adds to a job and is none at exactly 0 (a handling or door time): only a value
 * that rounds to 0 ms is checked, so leaving it at its default never warns.
 */
export function extraTime(field: string, d: Duration): TimedField[] {
  if (d.value === 0) return [];
  const ticks = durationTicks(d);
  return [{ field, ticks: ticks === null ? null : { kind: "constant", ticks } }];
}

/** Each kind's timed parameters, for the duration and zero-time-loop checks. */
export type FamilyDurations<F extends ObjectFamilyName> = KindTable<
  ObjectOfFamily<F>,
  TimedField[],
  [travels: Travels]
>;

export const label = (o: ModelObject): string => `${o.kind} "${o.id}"`;

export interface FamilyCheckInput {
  readonly graph: FlowGraph;
  readonly layout: Layout | undefined;
}

/** A family's own semantic check; validateModel runs these after the shared checks. */
export type FamilyCheck = (model: Model, input: FamilyCheckInput) => ValidationIssue[];
