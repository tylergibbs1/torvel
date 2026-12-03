import type { ProjectInput, StationState, TraceKind } from "@unbuilt/contracts";

export interface ObjectExpectation {
  readonly states?: Partial<Record<StationState, number>>;
  readonly entered?: number;
  readonly exited?: number;
  readonly finalOccupancy?: number;
  readonly meanOccupancy?: number;
  readonly meanTimeInObjectSeconds?: number;
  readonly utilizationCalendar?: number;
  readonly utilizationScheduled?: number;
}

/** [timeMs, kind, objectId, entityId] */
export type TraceRow = readonly [number, TraceKind, string, number | null];

export interface DeterministicExpectation {
  readonly arrivals?: number;
  readonly completions?: number;
  readonly scrapped?: number;
  readonly inSystemAtStart?: number;
  readonly inSystemAtEnd?: number;
  readonly created?: number;
  readonly consumed?: number;
  readonly meanQueueWaitSeconds?: number;
  readonly objects?: Readonly<Record<string, ObjectExpectation>>;
  readonly entityTypes?: Readonly<
    Record<string, { completed?: number; meanCycleSeconds?: number; unfinished?: number }>
  >;
  /** Exact trace, filtered to `kinds`. Requires a bounded trace in run settings. */
  readonly trace?: { readonly kinds: readonly TraceKind[]; readonly rows: readonly TraceRow[] };
}

export interface AnalyticExpectation {
  readonly utilization: number;
  readonly meanWip: number;
  readonly meanSystemTimeSeconds: number;
  /** Two-sided confidence level of the across-replication Student-t interval. */
  readonly confidence: 0.99;
  /** The station whose utilization is compared. */
  readonly stationId: string;
  readonly entityTypeId: string;
}

export type ReferenceFixture =
  | {
      readonly id: string;
      readonly title: string;
      readonly kind: "deterministic";
      readonly project: ProjectInput;
      readonly expected: DeterministicExpectation;
    }
  | {
      readonly id: string;
      readonly title: string;
      readonly kind: "analytic";
      readonly project: ProjectInput;
      readonly expected: AnalyticExpectation;
    };
