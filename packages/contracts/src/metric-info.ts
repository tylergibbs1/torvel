import {
  ENTITY_TYPE_METRICS,
  type MetricRef,
  OBJECT_METRICS,
  STATE_FRACTION_METRICS,
  SYSTEM_METRICS,
} from "./experiment.ts";
import { EntityTypeId, ObjectId } from "./ids.ts";
import type { ObjectKind } from "./model.ts";

export type SystemMetric = (typeof SYSTEM_METRICS)[number];
export type ObjectMetric = (typeof OBJECT_METRICS)[number];
export type EntityTypeMetric = (typeof ENTITY_TYPE_METRICS)[number];

/**
 * What a metric measures, which fixes its unit and display precision:
 * `count` entities counted, `level` a time-weighted number of entities,
 * `rate` entities per hour, `duration` seconds, `ratio` a 0..1 fraction.
 */
export type MetricQuantity = "count" | "level" | "rate" | "duration" | "ratio";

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
} as const satisfies Record<ObjectMetric, MetricInfo>;

export const ENTITY_TYPE_METRIC_INFO = {
  completed: { label: "Completed", quantity: "count" },
  cycleTimeMean: { label: "Cycle time (mean)", quantity: "duration" },
  unfinished: { label: "Unfinished", quantity: "count" },
} as const satisfies Record<EntityTypeMetric, MetricInfo>;

const FLOW: readonly ObjectMetric[] = ["entered", "exited"];
const HOLDS: readonly ObjectMetric[] = [...FLOW, "occupancyMean", "occupancyMax"];
const TIMED: readonly ObjectMetric[] = [...HOLDS, "timeInObjectMean"];

/**
 * Object metrics that mean something for each kind; the engine reports the
 * rest as null or a constant 0 (a sink's occupancy, a router's time inside).
 */
export const OBJECT_METRICS_BY_KIND = {
  source: ["exited"],
  sink: ["entered"],
  router: FLOW,
  queue: [...TIMED, "dropped", "timedOut"],
  processor: [
    ...TIMED,
    "utilizationCalendar",
    "utilizationScheduledAvailable",
    ...Object.values(STATE_FRACTION_METRICS),
  ],
  resourcePool: [
    "occupancyMean",
    "occupancyMax",
    "utilizationCalendar",
    "utilizationScheduledAvailable",
    "travelShare",
  ],
  batch: HOLDS,
  split: HOLDS,
  delay: TIMED,
  transportLink: TIMED,
  storage: TIMED,
  seize: TIMED,
  release: FLOW,
  gate: FLOW,
  match: TIMED,
  assemble: HOLDS,
  unbatch: HOLDS,
  assign: FLOW,
  measureStart: FLOW,
  measureEnd: [...FLOW, "measuredMean"],
} as const satisfies Record<ObjectKind, readonly ObjectMetric[]>;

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
  return null;
}
