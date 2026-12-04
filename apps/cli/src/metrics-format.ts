import { RunSummarySchema } from "@torvel/commands";
import {
  Estimate,
  type MetricQuantity,
  type MetricRef,
  metricInfo,
  OBJECT_KIND_LABELS,
  PairedDifference,
  parseMetricKey,
  RunManifest,
} from "@torvel/contracts";
import { z } from "zod";

/** Unit shown after a value and how a raw value is scaled and rounded for display. */
const DISPLAY: Record<MetricQuantity, { unit: string; scale: number; decimals: number }> = {
  count: { unit: "entities", scale: 1, decimals: 1 },
  level: { unit: "entities", scale: 1, decimals: 2 },
  rate: { unit: "/h", scale: 1, decimals: 2 },
  duration: { unit: "s", scale: 1, decimals: 1 },
  ratio: { unit: "%", scale: 100, decimals: 1 },
  value: { unit: "", scale: 1, decimals: 3 },
  amount: { unit: "L or kg", scale: 1, decimals: 2 },
};

interface Cells {
  readonly mean: string;
  /** `± 0.56`, or empty without an interval. */
  readonly ci: string;
  readonly unit: string;
  readonly note: string;
}

/** Mean and 95% CI half-width at the same precision for the metric's quantity, plus its unit. */
export function estimateCells(e: Estimate, quantity: MetricQuantity): Cells {
  const { unit, scale, decimals } = DISPLAY[quantity];
  const n = (x: number) => (x * scale).toFixed(decimals);
  switch (e.kind) {
    case "empty":
      return { mean: "—", ci: "", unit: "", note: "no observations" };
    case "insufficient":
      return { mean: n(e.mean), ci: "", unit, note: "1 replication, no CI" };
    case "interval":
      return { mean: n(e.mean), ci: `± ${n(e.ci.halfWidth)}`, unit, note: "" };
  }
}

interface Row extends Cells {
  readonly label: string;
}

interface Group {
  readonly title: string;
  readonly rows: readonly Row[];
}

/** Groups as titled blocks with one set of column widths, so values line up across groups. */
function render(groups: readonly Group[]): string[] {
  const rows = groups.flatMap((g) => g.rows);
  const w = (f: (r: Row) => string) => Math.max(0, ...rows.map((r) => f(r).length));
  const [label, mean, ci, unit] = [
    w((r) => r.label),
    w((r) => r.mean),
    w((r) => r.ci),
    w((r) => r.unit),
  ];
  return groups.map((g) =>
    [
      g.title,
      ...g.rows.map((r) =>
        `  ${r.label.padEnd(label)}  ${r.mean.padStart(mean)} ${r.ci.padEnd(ci)} ${r.unit.padEnd(unit)}  ${r.note}`.trimEnd(),
      ),
    ].join("\n"),
  );
}

/** Groups metric keys as System, then one group per object, then per entity type. */
function grouped<T>(
  entries: readonly (readonly [string, T])[],
  objectKinds: Readonly<Record<string, keyof typeof OBJECT_KIND_LABELS>>,
  row: (ref: MetricRef, value: T) => Row,
): Group[] {
  const groups = new Map<string, Row[]>();
  for (const [key, value] of entries) {
    const ref = parseMetricKey(key);
    if (ref === null) continue;
    const title =
      ref.scope === "system"
        ? "System"
        : ref.scope === "object"
          ? `${ref.objectId} (${labelOf(objectKinds[ref.objectId])})`
          : ref.scope === "entityType"
            ? `Entity type ${ref.entityTypeId}`
            : `Statistic ${ref.statisticId}`;
    groups.set(title, [...(groups.get(title) ?? []), row(ref, value)]);
  }
  return [...groups].map(([title, rows]) => ({ title, rows }));
}

function labelOf(kind: keyof typeof OBJECT_KIND_LABELS | undefined): string {
  return kind === undefined ? "object" : OBJECT_KIND_LABELS[kind].label;
}

const RunOutput = z.object({
  kind: z.literal("run"),
  runId: z.string(),
  manifest: RunManifest,
  summary: RunSummarySchema,
});

/** A run's provenance header, then metrics grouped by system and object, with units and CIs. */
export function formatRun(output: unknown): string | null {
  const parsed = RunOutput.safeParse(output);
  if (!parsed.success) return null;
  const { runId, manifest: m, summary } = parsed.data;
  const header = [
    `run ${runId}  scenario ${m.scenario}  status ${m.status}`,
    `seeds ${m.seeds.join(", ")} · engine ${m.engineVersion} · model ${m.modelHash.slice(0, 12)} · conservation ${summary.conservationBalanced ? "balanced" : "NOT balanced"}`,
    `Means over ${summary.replications} replication(s), ± is the 95% confidence interval half-width.`,
  ].join("\n");
  const groups = grouped(Object.entries(summary.metrics), summary.objectKinds, (ref, e) => ({
    label: metricInfo(ref).label,
    ...estimateCells(e, metricInfo(ref).quantity),
  }));
  const warnings = summary.warnings.map((w) => `warning: ${w.message}`);
  return [header, ...render(groups), ...(warnings.length ? [warnings.join("\n")] : [])].join(
    "\n\n",
  );
}

const CompareOutput = z.object({
  baseRunId: z.string(),
  candidateRunId: z.string(),
  paired: z.boolean(),
  metrics: z.array(
    z.object({
      metric: z.string(),
      base: Estimate,
      candidate: Estimate,
      difference: PairedDifference.nullable(),
    }),
  ),
  notes: z.array(z.string()),
});

/** Per metric: base, candidate and (when paired) the difference, each with its CI and unit. */
export function formatCompare(output: unknown): string | null {
  const parsed = CompareOutput.safeParse(output);
  if (!parsed.success) return null;
  const c = parsed.data;
  const header = [
    `candidate ${c.candidateRunId} minus base ${c.baseRunId}`,
    c.paired
      ? "Paired by seed (common random numbers); ± is the 95% confidence interval half-width."
      : "Not paired; compare the separate intervals.",
  ].join("\n");
  const groups = c.metrics.flatMap((m): Group[] => {
    const ref = parseMetricKey(m.metric);
    if (ref === null) return [];
    const q = metricInfo(ref).quantity;
    const rows: Row[] = [
      { label: "base", ...estimateCells(m.base, q) },
      { label: "candidate", ...estimateCells(m.candidate, q) },
      ...(m.difference
        ? [{ label: "difference", ...estimateCells(m.difference.estimate, q) }]
        : []),
    ];
    return [{ title: `${m.metric} (${metricInfo(ref).label})`, rows }];
  });
  return [header, ...render(groups), ...c.notes.map((n) => `note: ${n}`)].join("\n\n");
}
