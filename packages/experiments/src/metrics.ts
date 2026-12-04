import {
  type MetricRef,
  type Model,
  objectMetricApplies,
  type ReplicationResult,
  STATE_FRACTION_METRICS,
  STATION_STATES,
  type StationState,
  type ValidationIssue,
} from "@torvel/contracts";

const STATE_OF_METRIC = new Map<string, StationState>(
  STATION_STATES.map((s) => [STATE_FRACTION_METRICS[s], s]),
);

/** The metric's value in one replication; null when the result has none (e.g. nothing completed). */
export function readMetric(result: ReplicationResult, ref: MetricRef): number | null {
  switch (ref.scope) {
    case "system": {
      const s = result.system;
      switch (ref.metric) {
        case "arrivals":
          return s.arrivals;
        case "completions":
          return s.completions;
        case "scrapped":
          return s.scrapped;
        case "dropped":
          return s.dropped;
        case "throughputPerHour":
          return s.throughputPerHour;
        case "wipMean":
          return s.wip.mean;
        case "wipMax":
          return s.wip.max;
        case "queueWaitMean":
          return s.queueWait?.mean ?? null;
      }
      break;
    }
    case "object": {
      const o = result.objects[ref.objectId];
      if (o === undefined) return null;
      const state = STATE_OF_METRIC.get(ref.metric);
      if (state !== undefined) {
        const window = result.window.endSeconds - result.window.startSeconds;
        return o.states === null || window <= 0 ? null : o.states[state] / window;
      }
      switch (ref.metric) {
        case "entered":
          return o.entered;
        case "exited":
          return o.exited;
        case "dropped":
          return o.dropped;
        case "occupancyMean":
          return o.occupancy.mean;
        case "occupancyMax":
          return o.occupancy.max;
        case "timeInObjectMean":
          return o.timeInObject?.mean ?? null;
        case "utilizationCalendar":
          return o.utilization?.calendar ?? null;
        case "utilizationScheduledAvailable":
          return o.utilization?.scheduledAvailable ?? null;
      }
      break;
    }
    case "entityType": {
      const t = result.entityTypes[ref.entityTypeId];
      if (t === undefined) return null;
      switch (ref.metric) {
        case "completed":
          return t.completed;
        case "cycleTimeMean":
          return t.cycleTime?.mean ?? null;
        case "unfinished":
          return t.unfinished;
      }
    }
  }
  return null;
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
      else if (STATE_OF_METRIC.has(ref.metric) && !objectMetricApplies(obj.kind, ref.metric)) {
        fail(
          `"${ref.metric}" is reported for processors only, not ${obj.kind} "${obj.id}"`,
          obj.id,
        );
      } else if (
        UTILIZATION.has(ref.metric) &&
        obj.kind !== "processor" &&
        obj.kind !== "resourcePool"
      ) {
        fail(
          `"${ref.metric}" is reported for processors and resource pools only, not ${obj.kind} "${obj.id}"`,
          obj.id,
        );
      }
    } else if (ref.scope === "entityType") {
      if (!model.entityTypes.some((t) => t.id === ref.entityTypeId)) {
        fail(`Metric refers to unknown entity type "${ref.entityTypeId}"`);
      }
    }
  }
  return issues;
}
