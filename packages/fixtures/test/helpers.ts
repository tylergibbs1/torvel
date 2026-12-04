import {
  Layout,
  type LayoutInput,
  Project,
  type ProjectInput,
  type ReplicationResult,
  type Trace,
} from "@torvel/contracts";
import { executeRun, planRun, type RunOutput } from "@torvel/model";
import { expect } from "vitest";
import type { AnalyticMetric, DeterministicExpectation } from "../src/types.ts";

/** Parse, plan and execute a project exactly as a user-facing surface would. */
export function run(input: ProjectInput, layout?: LayoutInput): RunOutput {
  const planned = planRun(Project.parse(input), layout ? { layout: Layout.parse(layout) } : {});
  if (!planned.ok) throw new Error(planned.issues.map((i) => i.message).join("\n"));
  return executeRun(planned.plan);
}

export function completedReplications(
  output: RunOutput,
): { result: ReplicationResult; trace: Trace | null }[] {
  return output.outcomes.map((o) => {
    if (o.status !== "completed") throw new Error(`replication ${o.status}: ${JSON.stringify(o)}`);
    return { result: o.result, trace: o.trace };
  });
}

const close = (actual: number | null | undefined, expected: number, label: string) =>
  expect(actual, label).toBeCloseTo(expected, 6);

export function expectDeterministic(
  result: ReplicationResult,
  trace: Trace | null,
  e: DeterministicExpectation,
): void {
  const c = result.conservation;
  expect(c.balanced, "conservation balanced").toBe(true);
  if (e.arrivals !== undefined) expect(result.system.arrivals, "arrivals").toBe(e.arrivals);
  if (e.completions !== undefined)
    expect(result.system.completions, "completions").toBe(e.completions);
  if (e.scrapped !== undefined) expect(result.system.scrapped, "scrapped").toBe(e.scrapped);
  if (e.dropped !== undefined) {
    expect(result.system.dropped, "dropped").toBe(e.dropped);
    expect(c.dropped, "conservation.dropped").toBe(e.dropped);
  }
  if (e.inSystemAtStart !== undefined)
    expect(c.inSystemAtStart, "inSystemAtStart").toBe(e.inSystemAtStart);
  if (e.inSystemAtEnd !== undefined) expect(c.inSystemAtEnd, "inSystemAtEnd").toBe(e.inSystemAtEnd);
  if (e.created !== undefined) expect(c.created, "created").toBe(e.created);
  if (e.consumed !== undefined) expect(c.consumed, "consumed").toBe(e.consumed);
  if (e.meanQueueWaitSeconds !== undefined) {
    close(result.system.queueWait?.mean, e.meanQueueWaitSeconds, "mean queue wait");
  }
  for (const [id, oe] of Object.entries(e.objects ?? {})) {
    const m = result.objects[id as keyof typeof result.objects];
    expect(m, `metrics for ${id}`).toBeDefined();
    if (!m) continue;
    for (const [state, secs] of Object.entries(oe.states ?? {})) {
      close(m.states?.[state as keyof typeof m.states], secs, `${id}.states.${state}`);
    }
    if (oe.entered !== undefined) expect(m.entered, `${id}.entered`).toBe(oe.entered);
    if (oe.exited !== undefined) expect(m.exited, `${id}.exited`).toBe(oe.exited);
    if (oe.dropped !== undefined) expect(m.dropped, `${id}.dropped`).toBe(oe.dropped);
    if (oe.timedOut !== undefined) expect(m.timedOut, `${id}.timedOut`).toBe(oe.timedOut);
    if (oe.meanMeasuredSeconds !== undefined)
      close(m.measured?.mean, oe.meanMeasuredSeconds, `${id}.measured`);
    if (oe.finalOccupancy !== undefined)
      expect(m.occupancy.final, `${id}.final`).toBe(oe.finalOccupancy);
    if (oe.meanOccupancy !== undefined)
      close(m.occupancy.mean, oe.meanOccupancy, `${id}.meanOccupancy`);
    if (oe.meanTimeInObjectSeconds !== undefined) {
      close(m.timeInObject?.mean, oe.meanTimeInObjectSeconds, `${id}.timeInObject`);
    }
    if (oe.travelShare !== undefined)
      close(m.utilization?.travel, oe.travelShare, `${id}.utilization.travel`);
    if (oe.utilizationCalendar !== undefined) {
      close(m.utilization?.calendar, oe.utilizationCalendar, `${id}.utilization.calendar`);
    }
    const fe = oe.fluid;
    if (fe !== undefined) {
      const f = m.fluid;
      if (fe.amountIn !== undefined) close(f?.amountIn, fe.amountIn, `${id}.fluid.amountIn`);
      if (fe.amountOut !== undefined) close(f?.amountOut, fe.amountOut, `${id}.fluid.amountOut`);
      if (fe.finalLevel !== undefined) close(f?.level?.final, fe.finalLevel, `${id}.level.final`);
      if (fe.meanLevel !== undefined) close(f?.level?.mean, fe.meanLevel, `${id}.level.mean`);
      if (fe.maxLevel !== undefined) close(f?.level?.max, fe.maxLevel, `${id}.level.max`);
      for (const [product, amount] of Object.entries(fe.byProduct ?? {}))
        close(f?.byProduct?.[product], amount, `${id}.byProduct.${product}`);
    }
    if (oe.utilizationScheduled !== undefined) {
      close(
        m.utilization?.scheduledAvailable,
        oe.utilizationScheduled,
        `${id}.utilization.scheduled`,
      );
    }
  }
  for (const [id, te] of Object.entries(e.entityTypes ?? {})) {
    const m = result.entityTypes[id as keyof typeof result.entityTypes];
    expect(m, `entity type ${id}`).toBeDefined();
    if (!m) continue;
    if (te.completed !== undefined) expect(m.completed, `${id}.completed`).toBe(te.completed);
    if (te.unfinished !== undefined) expect(m.unfinished, `${id}.unfinished`).toBe(te.unfinished);
    if (te.meanCycleSeconds !== undefined)
      close(m.cycleTime?.mean, te.meanCycleSeconds, `${id}.cycle`);
  }
  for (const [id, de] of Object.entries(e.datasets ?? {})) {
    const d = result.datasets?.[id as keyof typeof result.datasets];
    expect(d, `dataset ${id}`).toBeDefined();
    expect(d?.timesSeconds, `${id}.times`).toEqual(de.timesSeconds);
    expect(d?.values, `${id}.values`).toEqual(de.values);
    expect(d?.final, `${id}.final`).toBe(de.final);
  }
  for (const [id, se] of Object.entries(e.statistics ?? {})) {
    const s = result.statistics?.[id as keyof typeof result.statistics];
    expect(s?.kind, `statistic ${id}`).toBe(se.kind);
    expect(s?.unit, `${id}.unit`).toBe(se.unit);
    for (const [k, v] of Object.entries(se)) {
      if (typeof v === "number") close(s?.[k as keyof typeof s] as number, v, `${id}.${k}`);
    }
  }
  if (e.trace) {
    expect(trace?.complete, "trace complete").toBe(true);
    const kinds = new Set(e.trace.kinds);
    const rows = (trace?.entries ?? [])
      .filter((t) => kinds.has(t.kind))
      .map((t) => [t.timeMs, t.kind, t.objectId, t.entityId]);
    expect(rows).toEqual(e.trace.rows);
  }
}

/** Reads the statistic an analytic check predicts from one replication. */
export function analyticMetric(r: ReplicationResult, m: AnalyticMetric): number {
  const object = (id: string) => r.objects[id as keyof typeof r.objects];
  switch (m.kind) {
    case "utilization":
      return object(m.objectId)?.utilization?.calendar ?? Number.NaN;
    case "wip":
      return r.system.wip.mean ?? Number.NaN;
    case "cycleTimeSeconds":
      return (
        r.entityTypes[m.entityTypeId as keyof typeof r.entityTypes]?.cycleTime?.mean ?? Number.NaN
      );
    case "throughputPerHour":
      return r.system.throughputPerHour ?? Number.NaN;
    case "stateShare": {
      const seconds = object(m.objectId)?.states?.[m.state] ?? Number.NaN;
      return seconds / (r.window.endSeconds - r.window.startSeconds);
    }
    case "meanOccupancy":
      return object(m.objectId)?.occupancy.mean ?? Number.NaN;
    case "droppedPerHour":
      return (r.system.dropped / (r.window.endSeconds - r.window.startSeconds)) * 3600;
  }
}
