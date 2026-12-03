import { describe, expect, it } from "vitest";
import {
  EntityTypeId,
  type MetricRef,
  metricInfo,
  metricKey,
  OBJECT_METRICS_BY_KIND,
  ObjectId,
  objectMetricApplies,
  parseMetricKey,
} from "../src/index.ts";

describe("metric keys", () => {
  const refs: MetricRef[] = [
    { scope: "system", metric: "throughputPerHour" },
    { scope: "object", objectId: ObjectId.parse("proc_cutting"), metric: "utilizationCalendar" },
    { scope: "entityType", entityTypeId: EntityTypeId.parse("part"), metric: "cycleTimeMean" },
  ];

  it.each(refs)("round-trips %j", (ref) => {
    expect(parseMetricKey(metricKey(ref))).toEqual(ref);
  });

  it.each([
    "system",
    "system.nope",
    "system.x.throughputPerHour",
    "object.utilizationCalendar",
    "object.Bad Id.utilizationCalendar",
    "other.x.y",
  ])("rejects %j", (key) => {
    expect(parseMetricKey(key)).toBeNull();
  });

  it("knows units and which object kinds a metric applies to", () => {
    expect(metricInfo(refs[0] as MetricRef).quantity).toBe("rate");
    expect(objectMetricApplies("processor", "utilizationCalendar")).toBe(true);
    expect(objectMetricApplies("queue", "utilizationCalendar")).toBe(false);
    expect(OBJECT_METRICS_BY_KIND.sink).toEqual(["entered"]);
  });
});
