import { EntityTypeId, ObjectId, type Project, type ReplicationResult } from "@torvel/contracts";
import { executeRun, planRun } from "@torvel/model";
import { torvelIds } from "./emit-torvel.ts";
import type { Kpi, KpiSamples } from "./kpis.ts";

const MINUTES_PER_SECOND = 1 / 60;

function required(value: number | null | undefined, what: string): number {
  if (value === null || value === undefined) throw new Error(`Torvel reported no ${what}`);
  return value;
}

/** Reads one KPI from an Torvel replication, in the units `kpisFor` declares. */
export function torvelKpi(kpi: Kpi, r: ReplicationResult): number {
  switch (kpi.kind) {
    case "throughput":
      return required(r.system.throughputPerHour, "throughput");
    case "timeInSystem": {
      let count = 0;
      let total = 0;
      for (const t of Object.values(r.entityTypes)) {
        if (t.cycleTime === null) continue;
        count += t.cycleTime.count;
        total += t.cycleTime.count * t.cycleTime.mean;
      }
      if (count === 0) throw new Error("Torvel completed no entities in the window");
      return (total / count) * MINUTES_PER_SECOND;
    }
    case "wip":
      return required(r.system.wip.mean, "WIP");
    case "dropped": {
      const window = r.window.endSeconds - r.window.startSeconds;
      return (r.system.dropped / window) * 3600;
    }
    case "classTimeInSystem": {
      const id = EntityTypeId.parse(kpi.cls);
      return (
        required(r.entityTypes[id]?.cycleTime?.mean, `cycle time of ${id}`) * MINUTES_PER_SECOND
      );
    }
    case "queueLength": {
      const id = ObjectId.parse(torvelIds.queue(kpi.station));
      return required(r.objects[id]?.occupancy.mean, `occupancy of ${id}`);
    }
    case "utilization": {
      const id = ObjectId.parse(torvelIds.processor(kpi.station));
      return required(r.objects[id]?.utilization?.calendar, `utilization of ${id}`);
    }
  }
}

/** Runs every replication of the project's own run settings and returns KPI samples. */
export function runTorvel(project: Project, kpis: readonly Kpi[]): KpiSamples {
  const planned = planRun(project);
  if (!planned.ok)
    throw new Error(`Torvel cannot run:\n  ${planned.issues.map((i) => i.message).join("\n  ")}`);
  const out: Record<string, number[]> = Object.fromEntries(kpis.map((k) => [k.id, []]));
  const { outcomes } = executeRun(planned.plan);
  for (const o of outcomes) {
    if (o.status !== "completed")
      throw new Error(`Torvel replication ${o.status}: ${"error" in o ? o.error.message : ""}`);
    for (const k of kpis) out[k.id]?.push(torvelKpi(k, o.result));
  }
  return out;
}
