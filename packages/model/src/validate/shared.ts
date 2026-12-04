import type {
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
import type { PathLengths } from "../paths.ts";

/**
 * A timed parameter converted to ticks; null when it cannot be represented, `computed` when an
 * expression gives it per entity (never assumed to be zero).
 */
export interface TimedField {
  readonly field: string;
  readonly ticks: TickDistribution | "computed" | null;
}

/** Each kind's timed parameters, for the duration and zero-time-loop checks. */
export type FamilyDurations<F extends ObjectFamilyName> = KindTable<
  ObjectOfFamily<F>,
  TimedField[],
  [lengths: PathLengths]
>;

export const label = (o: ModelObject): string => `${o.kind} "${o.id}"`;

export interface FamilyCheckInput {
  readonly graph: FlowGraph;
  readonly layout: Layout | undefined;
}

/** A family's own semantic check; validateModel runs these after the shared checks. */
export type FamilyCheck = (model: Model, input: FamilyCheckInput) => ValidationIssue[];
