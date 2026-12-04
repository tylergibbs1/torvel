import type { ValidModel } from "./spec.ts";

interface KpiBase {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  /** Equivalence tolerance relative to the Ciw mean (docs/audits/validation-data.md §6.2). */
  readonly margin: number;
}

/** One replication-level output both simulators report. */
export type Kpi =
  | (KpiBase & { readonly kind: "throughput" | "timeInSystem" | "wip" | "dropped" })
  | (KpiBase & { readonly kind: "utilization" | "queueLength"; readonly station: string })
  /** Time in system of one class; reported for models with priorities, where it differs by class. */
  | (KpiBase & { readonly kind: "classTimeInSystem"; readonly cls: string });
export type KpiKind = Kpi["kind"];

const MARGIN: Readonly<Record<KpiKind, number>> = {
  throughput: 0.02,
  utilization: 0.02,
  timeInSystem: 0.05,
  wip: 0.05,
  queueLength: 0.05,
  dropped: 0.05,
  classTimeInSystem: 0.05,
};

/** The KPIs compared for a model, in report order. Both runners compute exactly these ids. */
export function kpisFor(model: ValidModel): Kpi[] {
  const kpis: Kpi[] = [
    {
      id: "throughput",
      kind: "throughput",
      label: "Throughput",
      unit: "per h",
      margin: MARGIN.throughput,
    },
    {
      id: "timeInSystem",
      kind: "timeInSystem",
      label: "Mean time in system",
      unit: "min",
      margin: MARGIN.timeInSystem,
    },
    { id: "wip", kind: "wip", label: "Mean number in system", unit: "", margin: MARGIN.wip },
  ];
  if (model.classes.some((c) => c.priority !== undefined))
    for (const c of model.classes)
      kpis.push({
        id: `timeInSystem.${c.id}`,
        kind: "classTimeInSystem",
        label: `Mean time in system, ${c.name}`,
        unit: "min",
        margin: MARGIN.classTimeInSystem,
        cls: c.id,
      });
  const entries = new Set(model.classes.map((c) => c.entry));
  if (model.stations.some((s) => entries.has(s.id) && s.queueCapacity !== "unbounded"))
    kpis.push({
      id: "dropped",
      kind: "dropped",
      label: "Dropped at full entry",
      unit: "per h",
      margin: MARGIN.dropped,
    });
  for (const s of model.stations) {
    if (s.queueCapacity !== 0)
      kpis.push({
        id: `queueLength.${s.id}`,
        kind: "queueLength",
        label: `Mean queue length, ${s.name}`,
        unit: "",
        margin: MARGIN.queueLength,
        station: s.id,
      });
    kpis.push({
      id: `utilization.${s.id}`,
      kind: "utilization",
      label: `Utilization, ${s.name}`,
      unit: "",
      margin: MARGIN.utilization,
      station: s.id,
    });
  }
  return kpis;
}

/** Per-replication values keyed by KPI id. */
export type KpiSamples = Readonly<Record<string, readonly number[]>>;
