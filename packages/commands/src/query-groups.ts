import { canonicalJson, ObjectId } from "@torvel/contracts";
import { estimate, studentTQuantile } from "@torvel/experiments";
import { z } from "zod";

// Grouping and comparing rows of the run database (results.query). Each row is one run or one
// experiment arm with its mean per metric; a group's estimate treats those means as independent
// observations, so a group of one has no interval.

export const GroupBy = z
  .union([
    z.enum(["scenario", "engineVersion", "modelHash"]),
    z
      .object({ objectId: ObjectId, path: z.array(z.string().min(1)).min(1) })
      .strict()
      .describe(
        'The value a patch sets at objectId.path; rows that leave it alone group as "unset".',
      ),
  ])
  .describe(
    "Groups matching rows: by scenario, engine version, model hash, or the value of one patched field.",
  );
export type GroupBy = z.infer<typeof GroupBy>;

export interface GroupableRow {
  readonly scenario: string;
  readonly engineVersion: string | null;
  readonly modelHash: string | null;
  readonly patches: readonly { objectId: string; path: readonly string[]; value: unknown }[];
  readonly means: Readonly<Record<string, number | null>>;
}

function groupKey(row: GroupableRow, by: GroupBy): string {
  if (by === "scenario") return row.scenario;
  if (by === "engineVersion") return row.engineVersion ?? "unknown";
  if (by === "modelHash") return row.modelHash ?? "unknown";
  const patch = row.patches.find(
    (p) => p.objectId === by.objectId && canonicalJson(p.path) === canonicalJson(by.path),
  );
  return patch === undefined ? "unset" : canonicalJson(patch.value);
}

const Interval = z.object({ lower: z.number(), upper: z.number() }).strict();

const GroupMetric = z
  .object({
    n: z.number().int().describe("Rows with this metric."),
    mean: z.number().nullable(),
    ci95: Interval.nullable().describe("Student-t interval of the mean of the row means."),
    vsBase: z
      .object({
        difference: z.number(),
        ci95: Interval,
        df: z.number().describe("Welch-Satterthwaite degrees of freedom."),
      })
      .strict()
      .nullable()
      .describe(
        "This group minus the base group (Welch); null for the base or with under two rows on either side.",
      ),
  })
  .strict();

export const Group = z
  .object({
    key: z.string(),
    rows: z.number().int(),
    metrics: z.record(z.string(), GroupMetric),
  })
  .strict();
export type Group = z.infer<typeof Group>;

interface Sample {
  readonly n: number;
  readonly mean: number;
  readonly variance: number;
}

function sample(values: readonly number[]): Sample | null {
  if (values.length === 0) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance =
    values.length < 2
      ? 0
      : values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (values.length - 1);
  return { n: values.length, mean, variance };
}

/** Welch's interval for a − b (Welch 1947), or null when either side has under two values. */
export function welch(a: Sample, b: Sample) {
  if (a.n < 2 || b.n < 2) return null;
  const va = a.variance / a.n;
  const vb = b.variance / b.n;
  const se = Math.sqrt(va + vb);
  const difference = a.mean - b.mean;
  if (se === 0)
    return { difference, ci95: { lower: difference, upper: difference }, df: a.n + b.n - 2 };
  const df = ((va + vb) * (va + vb)) / ((va * va) / (a.n - 1) + (vb * vb) / (b.n - 1));
  const half = studentTQuantile(0.975, df) * se;
  return { difference, ci95: { lower: difference - half, upper: difference + half }, df };
}

export function groupRows(
  rows: readonly GroupableRow[],
  by: GroupBy,
  metrics: readonly string[],
  base: string | undefined,
): Group[] {
  const keyed = new Map<string, GroupableRow[]>();
  for (const row of rows) {
    const key = groupKey(row, by);
    keyed.set(key, [...(keyed.get(key) ?? []), row]);
  }
  const values = (members: readonly GroupableRow[], metric: string) =>
    members.flatMap((r) => {
      const v = r.means[metric];
      return v === null || v === undefined ? [] : [v];
    });
  const baseRows = base === undefined ? undefined : keyed.get(base);
  return [...keyed.entries()]
    .sort(([a], [b]) => (a === base ? -1 : b === base ? 1 : a.localeCompare(b)))
    .map(([key, members]) => ({
      key,
      rows: members.length,
      metrics: Object.fromEntries(
        metrics.map((metric) => {
          const own = values(members, metric);
          const e = estimate(own);
          const mine = sample(own);
          const theirs = baseRows === undefined ? null : sample(values(baseRows, metric));
          return [
            metric,
            {
              n: own.length,
              mean: e.kind === "empty" ? null : e.mean,
              ci95: e.kind === "interval" ? { lower: e.ci.lower, upper: e.ci.upper } : null,
              vsBase: key === base || mine === null || theirs === null ? null : welch(mine, theirs),
            },
          ];
        }),
      ),
    }));
}
