import {
  type EntityTypeMetric,
  type EntityTypeMetrics,
  isUnitHolder,
  type MetricRef,
  type Model,
  type ObjectMetric,
  type ObjectMetrics,
  objectMetricApplies,
  type ReplicationResult,
  STATE_FRACTION_METRICS,
  STATION_STATES,
  type StationState,
  type SystemMetric,
  statisticHas,
  statisticValue,
  type ValidationIssue,
} from "@torvel/contracts";

type StateFractionMetric = (typeof STATE_FRACTION_METRICS)[StationState];
type Result = ReplicationResult;
type ObjectResult = ObjectMetrics;
type TypeResult = EntityTypeMetrics;

const STATE_OF = Object.fromEntries(
  STATION_STATES.map((s) => [STATE_FRACTION_METRICS[s], s]),
) as Record<StateFractionMetric, StationState>;
const isStateMetric = (m: ObjectMetric): m is StateFractionMetric => m in STATE_OF;

// Records, not switches: a metric added to the contract without a reader does not compile.
const SYSTEM: Record<SystemMetric, (s: Result["system"]) => number | null> = {
  arrivals: (s) => s.arrivals,
  completions: (s) => s.completions,
  scrapped: (s) => s.scrapped,
  dropped: (s) => s.dropped,
  throughputPerHour: (s) => s.throughputPerHour,
  wipMean: (s) => s.wip.mean,
  wipMax: (s) => s.wip.max,
  queueWaitMean: (s) => s.queueWait?.mean ?? null,
};

const OBJECT: Record<
  Exclude<ObjectMetric, StateFractionMetric>,
  (o: ObjectResult) => number | null
> = {
  entered: (o) => o.entered,
  exited: (o) => o.exited,
  dropped: (o) => o.dropped,
  timedOut: (o) => o.timedOut,
  measuredMean: (o) => o.measured?.mean ?? null,
  occupancyMean: (o) => o.occupancy.mean,
  occupancyMax: (o) => o.occupancy.max,
  timeInObjectMean: (o) => o.timeInObject?.mean ?? null,
  utilizationCalendar: (o) => o.utilization?.calendar ?? null,
  utilizationScheduledAvailable: (o) => o.utilization?.scheduledAvailable ?? null,
  travelShare: (o) => o.utilization?.travel ?? null,
  amountIn: (o) => o.fluid?.amountIn ?? null,
  amountOut: (o) => o.fluid?.amountOut ?? null,
  levelMean: (o) => o.fluid?.level?.mean ?? null,
};

const ENTITY_TYPE: Record<EntityTypeMetric, (t: TypeResult) => number | null> = {
  completed: (t) => t.completed,
  cycleTimeMean: (t) => t.cycleTime?.mean ?? null,
  unfinished: (t) => t.unfinished,
};

/** The metric's value in one replication; null when the result has none (e.g. nothing completed). */
export function readMetric(result: ReplicationResult, ref: MetricRef): number | null {
  switch (ref.scope) {
    case "system":
      return SYSTEM[ref.metric](result.system);
    case "object": {
      const o = result.objects[ref.objectId];
      if (o === undefined) return null;
      const metric = ref.metric;
      if (!isStateMetric(metric)) return OBJECT[metric](o);
      const window = result.window.endSeconds - result.window.startSeconds;
      return o.states === null || window <= 0 ? null : o.states[STATE_OF[metric]] / window;
    }
    case "entityType": {
      const t = result.entityTypes[ref.entityTypeId];
      return t === undefined ? null : ENTITY_TYPE[ref.metric](t);
    }
    case "statistic": {
      const s = result.statistics?.[ref.statisticId];
      return s === undefined ? null : statisticValue(s, ref.metric);
    }
  }
}

const UTILIZATION = new Set(["utilizationCalendar", "utilizationScheduledAvailable"]);

/** Errors for metric references the model cannot produce. Ids and kinds never change across scenarios. */
export function checkMetricRefs(model: Model, refs: readonly MetricRef[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const fail = (message: string, objectId?: string) =>
    issues.push({
      severity: "error",
      code: "unknown_reference",
      message,
      ...(objectId === undefined ? {} : { objectId }),
    });
  for (const ref of refs) {
    if (ref.scope === "object") {
      const obj = model.objects.find((o) => o.id === ref.objectId);
      if (obj === undefined)
        fail(`Metric refers to unknown object "${ref.objectId}"`, ref.objectId);
      else if (isStateMetric(ref.metric) && !objectMetricApplies(obj.kind, ref.metric)) {
        fail(
          `"${ref.metric}" is reported for processors only, not ${obj.kind} "${obj.id}"`,
          obj.id,
        );
      } else if (UTILIZATION.has(ref.metric) && obj.kind !== "processor" && !isUnitHolder(obj)) {
        fail(
          `"${ref.metric}" is reported for processors, resource pools and fleets only, not ${obj.kind} "${obj.id}"`,
          obj.id,
        );
      }
    } else if (ref.scope === "entityType") {
      if (!model.entityTypes.some((t) => t.id === ref.entityTypeId)) {
        fail(`Metric refers to unknown entity type "${ref.entityTypeId}"`);
      }
    } else if (ref.scope === "statistic") {
      const s = model.statistics?.find((x) => x.id === ref.statisticId);
      if (s === undefined) fail(`Metric refers to unknown statistic "${ref.statisticId}"`);
      else if (!statisticHas(s.kind, ref.metric))
        fail(`A ${s.kind} statistic has no "${ref.metric}" (statistic "${s.id}")`);
    }
  }
  return issues;
}
