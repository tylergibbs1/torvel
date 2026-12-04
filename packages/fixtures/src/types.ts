import type {
  LayoutInput,
  ProjectInput,
  StationState,
  StatisticResult,
  TraceKind,
} from "@torvel/contracts";
import type { Provenance, Tolerance } from "./oracle/equivalence.ts";

export interface ObjectExpectation {
  readonly states?: Partial<Record<StationState, number>>;
  readonly entered?: number;
  readonly exited?: number;
  readonly dropped?: number;
  readonly timedOut?: number;
  /** Mean time since a Measure start, at a Measure end. */
  readonly meanMeasuredSeconds?: number;
  readonly finalOccupancy?: number;
  readonly meanOccupancy?: number;
  readonly meanTimeInObjectSeconds?: number;
  readonly utilizationCalendar?: number;
  readonly utilizationScheduled?: number;
  /** Share of a moving pool's unit time spent walking. */
  readonly travelShare?: number;
  /** A fluid object's amounts over the window, in base units (litres or kilograms). */
  readonly fluid?: {
    readonly amountIn?: number;
    readonly amountOut?: number;
    readonly finalLevel?: number;
    readonly meanLevel?: number;
    readonly maxLevel?: number;
    readonly byProduct?: Readonly<Record<string, number>>;
  };
}

/** [timeMs, kind, objectId, entityId] */
export type TraceRow = readonly [number, TraceKind, string, number | null];

export interface DeterministicExpectation {
  readonly arrivals?: number;
  readonly completions?: number;
  readonly scrapped?: number;
  readonly dropped?: number;
  readonly inSystemAtStart?: number;
  readonly inSystemAtEnd?: number;
  readonly created?: number;
  readonly consumed?: number;
  readonly meanQueueWaitSeconds?: number;
  readonly objects?: Readonly<Record<string, ObjectExpectation>>;
  readonly entityTypes?: Readonly<
    Record<string, { completed?: number; meanCycleSeconds?: number; unfinished?: number }>
  >;
  /** Dataset points and final value, exactly (seconds). */
  readonly datasets?: Readonly<
    Record<
      string,
      {
        readonly timesSeconds: readonly number[];
        readonly values: readonly number[];
        readonly final: number;
      }
    >
  >;
  /** User statistics over the window, each value to 1e-6. */
  readonly statistics?: Readonly<Record<string, StatisticResult>>;
  /** Exact trace, filtered to `kinds`. Requires a bounded trace in run settings. */
  readonly trace?: { readonly kinds: readonly TraceKind[]; readonly rows: readonly TraceRow[] };
}

/** A replication statistic an analytic fixture predicts. */
export type AnalyticMetric =
  /** Calendar utilization of a processor or resource pool. */
  | { readonly kind: "utilization"; readonly objectId: string }
  /** Time-weighted mean number of entities in the system. */
  | { readonly kind: "wip" }
  /** Mean time from creation to completion. */
  | { readonly kind: "cycleTimeSeconds"; readonly entityTypeId: string }
  | { readonly kind: "throughputPerHour" }
  /** Share of the window a processor spent in `state`. */
  | { readonly kind: "stateShare"; readonly objectId: string; readonly state: StationState }
  /** Time-weighted mean number of entities inside an object. */
  | { readonly kind: "meanOccupancy"; readonly objectId: string }
  /** Entities full queues dropped, per hour of the window. */
  | { readonly kind: "droppedPerHour" };

export interface AnalyticCheck {
  readonly metric: AnalyticMetric;
  /** Exact long-run value of the metric. */
  readonly trueValue: number;
  /** The run passes only if its whole 99% interval lies within trueValue ± tolerance. */
  readonly tolerance: Tolerance;
  readonly source: Provenance;
}

export interface AnalyticExpectation {
  readonly checks: readonly [AnalyticCheck, ...AnalyticCheck[]];
}

export type ReferenceFixture =
  | {
      readonly id: string;
      readonly title: string;
      readonly kind: "deterministic";
      readonly project: ProjectInput;
      /** Floor layout the project's Move To paths refer to. */
      readonly layout?: LayoutInput;
      readonly expected: DeterministicExpectation;
    }
  | {
      readonly id: string;
      readonly title: string;
      readonly kind: "analytic";
      readonly project: ProjectInput;
      readonly layout?: LayoutInput;
      readonly expected: AnalyticExpectation;
    };
