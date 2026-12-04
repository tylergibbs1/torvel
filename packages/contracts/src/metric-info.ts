import { STATISTIC_METRICS, StatisticId, type StatisticMetric } from "./analysis.ts";
import {
  ENTITY_TYPE_METRICS,
  type MetricRef,
  OBJECT_METRICS,
  SYSTEM_METRICS,
} from "./experiment.ts";
import { EntityTypeId, ObjectId } from "./ids.ts";
import { OBJECT_METRICS_BY_KIND, type ObjectKind } from "./objects/index.ts";

export { OBJECT_METRICS_BY_KIND } from "./objects/index.ts";

export type SystemMetric = (typeof SYSTEM_METRICS)[number];
export type ObjectMetric = (typeof OBJECT_METRICS)[number];
export type EntityTypeMetric = (typeof ENTITY_TYPE_METRICS)[number];

/**
 * What a metric measures, which fixes its unit and display precision:
 * `count` entities counted, `level` a time-weighted number of entities,
 * `rate` entities per hour, `duration` seconds, `ratio` a 0..1 fraction, `value` a user
 * statistic's own number (seconds when its expression is a duration), `amount` fluid in the
 * object's base unit (litres or kilograms).
 */
export type MetricQuantity = "count" | "level" | "rate" | "duration" | "ratio" | "value" | "amount";

export interface MetricInfo {
  readonly label: string;
  readonly quantity: MetricQuantity;
}

export const SYSTEM_METRIC_INFO = {
  arrivals: { label: "Arrivals", quantity: "count" },
  completions: { label: "Completions", quantity: "count" },
  scrapped: { label: "Scrapped", quantity: "count" },
  dropped: { label: "Dropped", quantity: "count" },
  throughputPerHour: { label: "Throughput", quantity: "rate" },
  wipMean: { label: "Work in process (mean)", quantity: "level" },
  wipMax: { label: "Work in process (max)", quantity: "level" },
  queueWaitMean: { label: "Queue wait (mean)", quantity: "duration" },
} as const satisfies Record<SystemMetric, MetricInfo>;

export const OBJECT_METRIC_INFO = {
  busyFraction: { label: "Busy (share of time)", quantity: "ratio" },
  blockedFraction: { label: "Blocked (share of time)", quantity: "ratio" },
  starvedFraction: { label: "Starved (share of time)", quantity: "ratio" },
  waitingResourceFraction: { label: "Waiting for resources (share of time)", quantity: "ratio" },
  downFraction: { label: "Down (share of time)", quantity: "ratio" },
  offShiftFraction: { label: "Off shift (share of time)", quantity: "ratio" },
  setupFraction: { label: "Setup (share of time)", quantity: "ratio" },
  entered: { label: "Entered", quantity: "count" },
  exited: { label: "Exited", quantity: "count" },
  dropped: { label: "Dropped (full or timed out)", quantity: "count" },
  timedOut: { label: "Timed out", quantity: "count" },
  measuredMean: { label: "Measured time (mean)", quantity: "duration" },
  occupancyMean: { label: "Occupancy (mean)", quantity: "level" },
  occupancyMax: { label: "Occupancy (max)", quantity: "level" },
  timeInObjectMean: { label: "Time in object (mean)", quantity: "duration" },
  utilizationCalendar: { label: "Utilization", quantity: "ratio" },
  utilizationScheduledAvailable: { label: "Utilization (available time)", quantity: "ratio" },
  travelShare: { label: "Walking (share of time)", quantity: "ratio" },
  amountIn: { label: "Amount in", quantity: "amount" },
  amountOut: { label: "Amount out", quantity: "amount" },
  levelMean: { label: "Level (mean)", quantity: "amount" },
} as const satisfies Record<ObjectMetric, MetricInfo>;

export const ENTITY_TYPE_METRIC_INFO = {
  completed: { label: "Completed", quantity: "count" },
  cycleTimeMean: { label: "Cycle time (mean)", quantity: "duration" },
  unfinished: { label: "Unfinished", quantity: "count" },
} as const satisfies Record<EntityTypeMetric, MetricInfo>;

const STATISTIC_METRIC_INFO = {
  count: { label: "Count", quantity: "count" },
  sum: { label: "Sum", quantity: "value" },
  mean: { label: "Mean", quantity: "value" },
  min: { label: "Minimum", quantity: "value" },
  max: { label: "Maximum", quantity: "value" },
  final: { label: "Final value", quantity: "value" },
} as const satisfies Record<StatisticMetric, MetricInfo>;

export function objectMetricApplies(kind: ObjectKind, metric: ObjectMetric): boolean {
  return (OBJECT_METRICS_BY_KIND[kind] as readonly ObjectMetric[]).includes(metric);
}

export function metricInfo(ref: MetricRef): MetricInfo {
  switch (ref.scope) {
    case "system":
      return SYSTEM_METRIC_INFO[ref.metric];
    case "object":
      return OBJECT_METRIC_INFO[ref.metric];
    case "entityType":
      return ENTITY_TYPE_METRIC_INFO[ref.metric];
    case "statistic":
      return STATISTIC_METRIC_INFO[ref.metric];
  }
}

const isOneOf = <T extends string>(list: readonly T[], s: string): s is T =>
  (list as readonly string[]).includes(s);

/** Inverse of `metricKey`; null for a key that names no known metric. */
export function parseMetricKey(key: string): MetricRef | null {
  const first = key.indexOf(".");
  const last = key.lastIndexOf(".");
  if (first < 0) return null;
  const scope = key.slice(0, first);
  const metric = key.slice(last + 1);
  if (scope === "system") {
    return first === last && isOneOf(SYSTEM_METRICS, metric) ? { scope, metric } : null;
  }
  if (first === last) return null;
  const id = key.slice(first + 1, last);
  if (scope === "object" && isOneOf(OBJECT_METRICS, metric)) {
    const objectId = ObjectId.safeParse(id);
    return objectId.success ? { scope, objectId: objectId.data, metric } : null;
  }
  if (scope === "entityType" && isOneOf(ENTITY_TYPE_METRICS, metric)) {
    const entityTypeId = EntityTypeId.safeParse(id);
    return entityTypeId.success ? { scope, entityTypeId: entityTypeId.data, metric } : null;
  }
  if (scope === "statistic" && isOneOf(STATISTIC_METRICS, metric)) {
    const statisticId = StatisticId.safeParse(id);
    return statisticId.success ? { scope, statisticId: statisticId.data, metric } : null;
  }
  return null;
}
