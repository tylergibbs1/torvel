import {
  type Estimate,
  type ExperimentResult,
  type ModelObject,
  metricKey,
  ObjectId,
  ObjectiveVerdict,
  ScenarioRef,
} from "@torvel/contracts";
import { z } from "zod";
import type { RunRecord } from "./results.ts";

/**
 * Concise views of results for agents: the numbers needed to decide the next
 * step, rounded, with names next to ids. A concise run is about a quarter of
 * the detailed one; a concise experiment stays small at any replication count
 * because it carries no per-replication data or manifests.
 */

const sig4 = (x: number) => Number(x.toPrecision(4));

/** A mean with its 95% confidence half-width; `ci95` is null with fewer than two values. */
const Value = z
  .object({
    mean: z.number().nullable(),
    ci95: z.number().nullable(),
    unit: z.string(),
  })
  .strict();
type Value = z.infer<typeof Value>;

const UNITS: Readonly<Record<string, string>> = {
  arrivals: "entities",
  completions: "entities",
  scrapped: "entities",
  dropped: "entities",
  throughputPerHour: "entities/h",
  wipMean: "entities",
  wipMax: "entities",
  queueWaitMean: "s",
  occupancyMean: "entities",
  timeInObjectMean: "s",
  timedOut: "entities",
  measuredMean: "s",
  travelShare: "fraction",
  utilizationCalendar: "fraction",
  utilizationScheduledAvailable: "fraction",
};

/** Fluid amounts are in each object's own base unit, read from the run. */
const FLUID_METRICS = new Set(["amountIn", "amountOut", "levelMean"]);

function value(e: Estimate | undefined, metric: string, unit = UNITS[metric] ?? ""): Value {
  if (e === undefined || e.kind === "empty") return { mean: null, ci95: null, unit };
  if (e.kind === "insufficient") return { mean: sig4(e.mean), ci95: null, unit };
  return { mean: sig4(e.mean), ci95: sig4(e.ci.halfWidth), unit };
}

export const ConciseRun = z
  .object({
    kind: z.literal("run"),
    responseFormat: z.literal("concise"),
    runId: z.string(),
    scenario: ScenarioRef,
    status: z.string(),
    replications: z.number().int(),
    /** System KPIs by metric name, e.g. throughputPerHour. */
    system: z.record(z.string(), Value),
    /** Per object, in model order, with its name. */
    objects: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          kind: z.string(),
          metrics: z.record(z.string(), Value),
        })
        .strict(),
    ),
    /** User statistics by id, then metric (count, sum, mean, min, max, final); only when the model has some. */
    statistics: z.record(z.string(), z.record(z.string(), Value)).optional(),
    warnings: z.array(z.string()),
    note: z.string(),
  })
  .strict();
export type ConciseRun = z.infer<typeof ConciseRun>;

function fluidUnit(run: RunRecord, id: string): string | undefined {
  return run.replications[0]?.objects[ObjectId.parse(id)]?.fluid?.unit;
}

/** `objects` names objects of the current model; an object removed since keeps its id as name. */
export function conciseRun(run: RunRecord, objects: readonly ModelObject[]): ConciseRun {
  const system: Record<string, Value> = {};
  const byObject = new Map<string, Record<string, Value>>();
  const statistics: Record<string, Record<string, Value>> = {};
  const units = new Map<string, string>();
  for (const r of run.replications) {
    for (const [id, st] of Object.entries(r.statistics ?? {}))
      units.set(id, st.unit === "s" ? "s" : "");
  }
  const statisticUnit = (id: string) => units.get(id) ?? "";
  for (const [key, estimate] of Object.entries(run.summary.metrics)) {
    const [scope, ...rest] = key.split(".");
    const metric = rest.at(-1) ?? key;
    if (scope === "system") system[metric] = value(estimate, metric);
    else if (scope === "object" && rest.length === 2) {
      const id = rest[0] as string;
      const metrics = byObject.get(id) ?? {};
      const fluid = FLUID_METRICS.has(metric) ? fluidUnit(run, id) : undefined;
      metrics[metric] = value(estimate, metric, fluid);
      byObject.set(id, metrics);
    } else if (scope === "statistic" && rest.length === 2) {
      const id = rest[0] as string;
      statistics[id] = { ...statistics[id], [metric]: value(estimate, metric, statisticUnit(id)) };
    }
  }
  const order = new Map(objects.map((o, i) => [o.id as string, i]));
  const rows = [...byObject.entries()]
    .sort(([a], [b]) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9))
    .map(([id, metrics]) => ({
      id,
      name: objects.find((o) => o.id === id)?.name ?? id,
      kind: run.summary.objectKinds[id as keyof typeof run.summary.objectKinds] ?? "unknown",
      metrics,
    }));
  return {
    kind: "run",
    responseFormat: "concise",
    runId: run.runId,
    scenario: run.manifest.scenario,
    status: run.manifest.status,
    replications: run.summary.replications,
    system,
    objects: rows,
    ...(Object.keys(statistics).length > 0 ? { statistics } : {}),
    warnings: run.summary.warnings.slice(0, 10).map((w) => w.message),
    note: `Means over ${run.summary.replications} replications; ci95 is the 95% confidence half-width (null below 2 replications). utilizationCalendar counts off-shift time as idle. responseFormat "detailed" adds the manifest (seeds, model hash, metric definitions) and full estimates.`,
  };
}

/** How a comparison was judged: within its Holm family, never alone. */
const Judged = z
  .object({
    method: z.literal("holm"),
    /** Comparisons in the family (candidates compared with the baseline on this metric). */
    familySize: z.number().int().min(1),
    adjustedP: z.number(),
    /** Confidence level of `half`: the level Holm judged this comparison at. */
    level: z.number(),
    significant: z.boolean(),
  })
  .strict();

const ArmObjective = z
  .object({
    metric: z.string(),
    value: Value,
    /** Candidate minus baseline, paired by seed; null for the baseline or without pairs. */
    vsBaseline: z
      .object({
        mean: z.number().nullable(),
        /** Interval half-width at `judged.level`; null below two pairs. */
        half: z.number().nullable(),
        /** Null when there are too few pairs to test (it then counts as not significant). */
        judged: Judged.nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();

export const ConciseExperiment = z
  .object({
    kind: z.literal("experiment"),
    responseFormat: z.literal("concise"),
    experimentId: z.string(),
    name: z.string(),
    status: z.string(),
    replicationsPerArm: z.number().int(),
    objectives: z.array(z.string()),
    /** Null when nothing could be ranked (e.g. cancelled before any replication finished). */
    verdict: ObjectiveVerdict.nullable(),
    ranking: z.array(z.object({ rank: z.number().int(), arm: z.string() }).strict()),
    arms: z.array(
      z
        .object({
          id: z.string(),
          label: z.string(),
          role: z.string(),
          status: z.string(),
          /** Each patch as `objectId.path = value`. */
          patches: z.array(z.string()),
          feasibility: z.string(),
          metrics: z.array(ArmObjective),
        })
        .strict(),
    ),
    note: z.string(),
    /** Present for a study: its finding without the point list (results.get detailed has it). */
    study: z
      .object({
        method: z.string(),
        statement: z.string(),
        budget: z.object({ points: z.number().int(), runs: z.number().int() }).strict(),
        analysis: z.record(z.string(), z.unknown()),
        references: z.array(z.string()),
        /** Arms listed above out of all arms; the rest are design points. */
        armsShown: z.number().int(),
        armsTotal: z.number().int(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ConciseExperiment = z.infer<typeof ConciseExperiment>;

/** Most arms a concise study lists: the baseline and the points its analysis names. */
const STUDY_ARMS = 12;

/** Arms a study's concise view lists: the baseline, then the points its analysis singles out. */
function studyArms(result: ExperimentResult): Set<string> {
  const a = result.study?.analysis;
  const named: string[] = ["baseline"];
  if (a?.kind === "optimize") {
    if (a.selection.selected !== null) named.push(a.selection.selected);
    named.push(...a.selection.finalists, ...a.history.map((h) => h.arm).reverse());
  }
  if (a?.kind === "calibrate" && a.best !== null) named.push(a.best.arm);
  if (a?.kind === "precision") named.push(...result.arms.map((x) => x.id));
  if (a?.kind === "sweep") named.push(...a.points.map((p) => p.arm));
  return new Set(named.slice(0, STUDY_ARMS));
}

export function conciseExperiment(
  experimentId: string,
  result: ExperimentResult,
): ConciseExperiment {
  const metricName = (key: string) => key.split(".").at(-1) ?? key;
  const shown = result.study === undefined ? null : studyArms(result);
  const arms = shown === null ? result.arms : result.arms.filter((a) => shown.has(a.id));
  const study = result.study;
  return {
    kind: "experiment",
    responseFormat: "concise",
    experimentId,
    name: result.definition.name,
    status: result.status,
    replicationsPerArm: result.definition.replications,
    objectives: result.definition.objectives.map((o) => `${metricKey(o.metric)} (${o.direction})`),
    verdict: result.ranking?.verdict ?? null,
    ranking: result.ranking?.entries.map((e) => ({ rank: e.rank, arm: e.arm })) ?? [],
    arms: arms.map((arm) => ({
      id: arm.id,
      label: arm.label,
      role: arm.role,
      status: arm.status,
      patches: arm.patches.map(
        (p) => `${p.objectId}.${p.path.join(".")} = ${JSON.stringify(p.value)}`,
      ),
      feasibility: arm.feasibility.status,
      metrics: arm.summaries.map((s) => {
        const diff = s.difference?.estimate;
        const t = s.test;
        return {
          metric: s.metric,
          value: value(s.estimate, metricName(s.metric)),
          vsBaseline:
            diff === undefined
              ? null
              : t !== null
                ? {
                    mean: sig4(t.mean),
                    half: sig4(t.interval.halfWidth),
                    judged: {
                      method: t.family.method,
                      familySize: t.family.size,
                      adjustedP: sig4(t.adjustedP),
                      level: sig4(t.interval.level),
                      significant: t.significant,
                    },
                  }
                : {
                    mean: diff.kind === "empty" ? null : sig4(diff.mean),
                    half: null,
                    judged: null,
                  },
        };
      }),
    })),
    note: 'Paired differences use common random numbers. Each metric\'s comparisons against the baseline are judged together with Holm\'s step-down (family-wise error ≤ 5%): "significant" means the Holm-adjusted p-value is ≤ 0.05, and "half" is the interval at "level", which excludes zero exactly then. The verdict names a best observed arm only when its comparison is significant within that family; it is never a proven optimum. responseFormat "detailed" adds per-replication values, quantiles, manifests and assumptions.',
    ...(study === undefined
      ? {}
      : {
          study: {
            method: study.analysis.kind,
            statement: study.statement,
            budget: study.budget,
            analysis: Object.fromEntries(
              Object.entries(study.analysis).filter(([k]) => k !== "points" && k !== "kind"),
            ),
            references: study.references,
            armsShown: arms.length,
            armsTotal: result.arms.length,
          },
        }),
  };
}
