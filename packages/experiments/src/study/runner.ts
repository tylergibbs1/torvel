import {
  BASELINE_ARM,
  canonicalJson,
  type Factor,
  type Layout,
  type ParameterPatch,
  type Project,
  type ReplicationRecord,
  type RunSettings,
  ScenarioId,
  type ScenarioRef,
} from "@torvel/contracts";
import type { ReplicationExecutor } from "../executor.ts";
import { type PlannedArm, planArm, type TrackedMetric } from "../plan.ts";

export type PatchValue = ParameterPatch["value"];
export type FactorValues = Readonly<Record<string, PatchValue>>;

export interface RunnerOptions {
  readonly project: Project;
  readonly layout: Layout | undefined;
  readonly settings: RunSettings;
  /** Resolved horizon and warm-up in ticks. */
  readonly horizon: number;
  readonly warmup: number;
  readonly scenario: ScenarioRef;
  readonly baseSeed: number;
  readonly metrics: readonly TrackedMetric[];
  readonly executor: ReplicationExecutor;
  readonly signal: AbortSignal;
  /** Called after every settled replication with the running count. */
  readonly onReplication?: (settled: number) => void;
}

/** Seed of replication `i`: the sequential policy, so every arm shares it (common random numbers). */
export const seedOf = (baseSeed: number, i: number) => (baseSeed + i) >>> 0;

/**
 * Owns a study's arms and their replication records. Arms are compiled on first use and keyed by
 * their factor values, so a point the search proposes twice runs once; replication i of every
 * arm uses the same seed. Results are stored by (arm, replication), so dispatch order and
 * concurrency never change them.
 */
export class PointRunner {
  readonly arms: PlannedArm[] = [];
  /** Factor values of each arm; null for the baseline and explicit candidates. */
  readonly values: (FactorValues | null)[] = [];
  readonly records: ReplicationRecord[][] = [];
  private readonly byKey = new Map<string, number>();
  private readonly prefix: string;
  private settled = 0;
  private readonly o: RunnerOptions;

  constructor(o: RunnerOptions) {
    this.o = o;
    const taken = o.project.scenarios.map((s) => s.id as string);
    let prefix = "pt";
    for (let n = 2; taken.some((id) => id.startsWith(`${prefix}_`)); n++) prefix = `pt${n}`;
    this.prefix = prefix;
    this.add(
      { id: BASELINE_ARM, role: "baseline", label: "Baseline", scenario: o.scenario, patches: [] },
      null,
    );
  }

  get cancelled(): boolean {
    return this.o.signal.aborted;
  }

  /** Most replications any arm has run; the length of the seed list the result reports. */
  get depth(): number {
    return Math.max(0, ...this.records.map((r) => r.length));
  }

  /** The arm for these factor values, compiled on first use. */
  armFor(factors: readonly Factor[], values: FactorValues): number {
    const key = canonicalJson(values);
    const known = this.byKey.get(key);
    if (known !== undefined) return known;
    const id = ScenarioId.parse(`${this.prefix}_${this.arms.length}`);
    const patches = factors.map((f) => ({
      objectId: f.objectId,
      path: [...f.path],
      value: values[f.id] as PatchValue,
    }));
    const label = factors.map((f) => `${f.id}=${JSON.stringify(values[f.id])}`).join(", ");
    const arm = this.add(
      { id, role: "candidate", label, scenario: this.o.scenario, patches },
      values,
    );
    this.byKey.set(key, arm);
    return arm;
  }

  /** An explicit candidate arm (precision studies). */
  addCandidate(c: {
    id: ScenarioRef;
    label: string;
    scenario: ScenarioRef;
    patches: readonly ParameterPatch[];
  }): number {
    return this.add({ ...c, role: "candidate" }, null);
  }

  private add(
    spec: Omit<PlannedArm, "plan" | "patches"> & { patches: readonly ParameterPatch[] },
    values: FactorValues | null,
  ): number {
    const plan = planArm(this.o.project, this.o.settings, this.o.layout, spec);
    const base =
      spec.scenario === "baseline"
        ? []
        : (this.o.project.scenarios.find((s) => s.id === spec.scenario)?.patches ?? []);
    this.arms.push({ ...spec, patches: [...base, ...spec.patches], plan });
    this.values.push(values);
    this.records.push([]);
    return this.arms.length - 1;
  }

  /**
   * Runs replications [from, to) of each listed arm that has not run them yet, replication-major
   * so a cancelled study still pairs across arms. Resolves when all settled.
   */
  async run(arms: readonly number[], from: number, to: number): Promise<void> {
    const tasks: { arm: number; replication: number }[] = [];
    for (let r = from; r < to; r++) {
      for (const arm of new Set(arms)) {
        if ((this.records[arm] as ReplicationRecord[])[r] === undefined)
          tasks.push({ arm, replication: r });
      }
    }
    let next = 0;
    const lane = async () => {
      while (next < tasks.length) {
        const t = tasks[next++] as { arm: number; replication: number };
        const record = await this.runOne(t.arm, t.replication);
        (this.records[t.arm] as ReplicationRecord[])[t.replication] = record;
        this.o.onReplication?.(++this.settled);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, this.o.executor.concurrency) }, lane));
  }

  private async runOne(arm: number, replication: number): Promise<ReplicationRecord> {
    const seed = seedOf(this.o.baseSeed, replication);
    const planned = this.arms[arm] as PlannedArm;
    if (this.o.signal.aborted) return { status: "cancelled", replication, seed };
    if (!planned.plan.ok) {
      const message = planned.plan.issues[0]?.message ?? "the patched model is invalid";
      return {
        status: "failed",
        replication,
        seed,
        error: { code: "validation_failed", message },
      };
    }
    return this.o.executor
      .run(
        {
          arm: planned.id,
          model: planned.plan.engineModel,
          source: planned.plan.source,
          replication,
          seed,
          horizon: this.o.horizon,
          warmup: this.o.warmup,
          metrics: this.o.metrics,
          wipBuckets: null,
        },
        this.o.signal,
      )
      .catch(
        (err: unknown): ReplicationRecord => ({
          status: "failed",
          replication,
          seed,
          error: { code: "internal", message: err instanceof Error ? err.message : String(err) },
        }),
      );
  }

  /** The arm's value of `key` by replication over [0, upTo); null where it has none. */
  column(arm: number, key: string, upTo = this.depth): (number | null)[] {
    const recs = this.records[arm] ?? [];
    return Array.from({ length: upTo }, (_, i) => {
      const r = recs[i];
      return r?.status === "completed" ? (r.values[key] ?? null) : null;
    });
  }

  /** Completed values of `key` for the arm. */
  present(arm: number, key: string): number[] {
    return this.column(arm, key).filter((v): v is number => v !== null);
  }

  /** Mean of the arm's completed values of `key`; null when it has none or any replication failed. */
  mean(arm: number, key: string): number | null {
    if ((this.records[arm] ?? []).some((r) => r?.status === "failed")) return null;
    const xs = this.present(arm, key);
    return xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length;
  }
}
