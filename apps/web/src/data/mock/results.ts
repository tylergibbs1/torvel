import { settingsOfDefinition } from "../server/experiments.ts";
import type {
  ExperimentDefinition,
  ExperimentResults,
  KpiDefinition,
  KpiKey,
  ScenarioResult,
} from "../types.ts";
import { OBJECTIVE_KEYS } from "../types.ts";
import { mulberry32 } from "./rng.ts";
import { SAMPLE_IDS, sampleProject } from "./sample-line.ts";

const KPI_TEXT: readonly Omit<KpiDefinition, "objective">[] = [
  {
    key: "throughput",
    label: "Throughput",
    unit: "/h",
    domain: "nonNegative",
    decimals: 1,
    definition:
      "Entities reaching Exit after warm-up, divided by the measurement window (per-entity count).",
  },
  {
    key: "cycleTime",
    label: "Mean cycle time",
    unit: "min",
    domain: "nonNegative",
    decimals: 1,
    definition:
      "Mean of (exit time − creation time) over entities completed in the window (per-entity).",
  },
  {
    key: "wip",
    label: "Mean WIP",
    unit: "entities",
    domain: "nonNegative",
    decimals: 1,
    definition: "Time-weighted mean number of entities in the system over the window.",
  },
  {
    key: "utilization",
    label: "Assembly utilization",
    unit: "%",
    domain: "nonNegative",
    decimals: 1,
    definition: "Busy server-time ÷ scheduled available server-time at Assembly (time-weighted).",
  },
];

interface Profile {
  mean: Record<KpiKey, number>;
  sd: Record<KpiKey, number>;
  util: ScenarioResult["utilizationByBlock"];
  wipLevel: number;
}

const PROFILES: Record<string, Profile> = {
  baseline: {
    mean: { throughput: 49.6, cycleTime: 21.4, wip: 17.8, utilization: 88.2 },
    sd: { throughput: 1.9, cycleTime: 2.6, wip: 2.1, utilization: 2.2 },
    util: [
      {
        block: "Cutting",
        busy: 0.74,
        blocked: 0.13,
        starved: 0.08,
        down: 0.05,
        offShift: 0,
        setup: 0,
      },
      {
        block: "Assembly",
        busy: 0.88,
        blocked: 0.01,
        starved: 0.07,
        down: 0.04,
        offShift: 0,
        setup: 0,
      },
      {
        block: "Inspection",
        busy: 0.46,
        blocked: 0,
        starved: 0.54,
        down: 0,
        offShift: 0,
        setup: 0,
      },
    ],
    wipLevel: 17.8,
  },
  asm_plus_operator: {
    mean: { throughput: 58.1, cycleTime: 13.2, wip: 11.9, utilization: 79.5 },
    sd: { throughput: 1.6, cycleTime: 1.7, wip: 1.4, utilization: 2.4 },
    util: [
      {
        block: "Cutting",
        busy: 0.8,
        blocked: 0.04,
        starved: 0.11,
        down: 0.05,
        offShift: 0,
        setup: 0,
      },
      {
        block: "Assembly",
        busy: 0.8,
        blocked: 0.02,
        starved: 0.14,
        down: 0.04,
        offShift: 0,
        setup: 0,
      },
      {
        block: "Inspection",
        busy: 0.54,
        blocked: 0,
        starved: 0.46,
        down: 0,
        offShift: 0,
        setup: 0,
      },
    ],
    wipLevel: 11.9,
  },
  bigger_buffer: {
    mean: { throughput: 51.0, cycleTime: 24.9, wip: 21.6, utilization: 90.4 },
    sd: { throughput: 1.8, cycleTime: 3.1, wip: 2.6, utilization: 1.9 },
    util: [
      {
        block: "Cutting",
        busy: 0.79,
        blocked: 0.06,
        starved: 0.1,
        down: 0.05,
        offShift: 0,
        setup: 0,
      },
      {
        block: "Assembly",
        busy: 0.9,
        blocked: 0.01,
        starved: 0.05,
        down: 0.04,
        offShift: 0,
        setup: 0,
      },
      {
        block: "Inspection",
        busy: 0.47,
        blocked: 0,
        starved: 0.53,
        down: 0,
        offShift: 0,
        setup: 0,
      },
    ],
    wipLevel: 21.6,
  },
};

/** The sample's stations by the names the mock profiles use. */
const MOCK_STATION_IDS: Readonly<Record<string, string>> = {
  Cutting: SAMPLE_IDS.cutting,
  Assembly: SAMPLE_IDS.assembly,
  Inspection: SAMPLE_IDS.inspection,
};

function normal(u: () => number) {
  return Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}

/** Deterministic fake results. Replications share a "seed effect" to mimic common random numbers. */
export function mockResults(def: ExperimentDefinition): ExperimentResults {
  const n = def.replications;
  const seeds = Array.from({ length: n }, (_, i) => def.baseSeed + i);
  const shared = mulberry32(def.baseSeed);
  const seedEffect = seeds.map(() => normal(shared));
  const scenarios = [def.baseline, ...def.candidates].map((scenario, si): ScenarioResult => {
    const p = PROFILES[scenario] ?? PROFILES.baseline;
    if (!p) throw new Error("missing baseline profile");
    const u = mulberry32(def.baseSeed * 31 + si * 7919);
    const values = {} as Record<KpiKey, number[]>;
    for (const k of ["throughput", "cycleTime", "wip", "utilization"] as const) {
      const sign = k === "throughput" ? 1 : k === "utilization" ? 0.5 : -1;
      values[k] = seedEffect.map((z) => p.mean[k] + p.sd[k] * (0.75 * sign * z + 0.55 * normal(u)));
    }
    const hours =
      def.horizon.value *
      (def.horizon.unit === "h" ? 1 : def.horizon.unit === "min" ? 1 / 60 : 1 / 3600);
    const wipSeries = Array.from({ length: 49 }, (_, i) => {
      const t = (i / 48) * hours;
      const ramp = 1 - Math.exp(-t * 2.2);
      const wobble = Math.sin(t * 2.1 + si) * 0.9 + Math.sin(t * 5.3) * 0.5;
      const mean = p.wipLevel * ramp + wobble * ramp;
      const half = (1.2 + 0.5 * ramp) * (10 / Math.max(2, n)) ** 0.5;
      return { t, mean, lo: Math.max(0, mean - half), hi: mean + half };
    });
    // Per-replication busy share by block id, sharing the seed effect like the KPIs (paired).
    const busyByBlock = Object.fromEntries(
      p.util.flatMap((b) => {
        const id = MOCK_STATION_IDS[b.block];
        return id === undefined
          ? []
          : [[id, seedEffect.map((z) => b.busy + 0.02 * z + 0.012 * normal(u))]];
      }),
    );
    return {
      scenario,
      name: sampleProject.scenarios.find((s) => s.id === scenario)?.name ?? scenario,
      values,
      utilizationByBlock: p.util,
      busyByBlock,
      wipSeries,
      feasibility: "unknown",
    };
  });
  const kpis = KPI_TEXT.map((k): KpiDefinition => {
    const objective = OBJECTIVE_KEYS.find((o) => o === k.key);
    const direction = objective === undefined ? undefined : def.objectives[objective];
    return direction === undefined ? { ...k, objective: null } : { ...k, objective: direction };
  });
  return {
    experiment: def.id,
    kpis,
    scenarios,
    replications: n,
    seeds,
    settings: settingsOfDefinition(def),
    provenance: { revision: null, modelHash: "" },
    partial: null,
    study: null,
  };
}
