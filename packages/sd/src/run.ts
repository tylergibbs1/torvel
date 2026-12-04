import type { CompiledSd } from "./compile.ts";
import type { Var } from "./resolve.ts";
import type { SdIssue, SdMethod } from "./schema.ts";

export interface SdRunOptions {
  readonly method?: SdMethod;
  /** Record every n-th step (1: every step). The last step is always recorded. */
  readonly every?: number;
  /** Variables to record, by name; default every stock, flow and aux. */
  readonly outputs?: readonly string[];
}

export interface SdSeries {
  readonly method: SdMethod;
  readonly dt: number;
  readonly steps: number;
  readonly times: number[];
  /** By the name the model spells. */
  readonly series: Record<string, number[]>;
  readonly final: Record<string, number>;
}

export type SdRunResult =
  | { readonly ok: true; readonly result: SdSeries }
  | { readonly ok: false; readonly issues: readonly SdIssue[] };

/** Integrates a compiled model from start to stop on its own clock. */
export function runSd(compiled: CompiledSd, options: SdRunOptions = {}): SdRunResult {
  const picked: Var[] = [];
  const issues: SdIssue[] = [];
  for (const name of options.outputs ?? []) {
    const v = compiled.variable(name);
    if (v === undefined) {
      issues.push({
        code: "unknown_name",
        path: `outputs.${name}`,
        message: `${name} is not a variable`,
      });
    } else picked.push(v);
  }
  if (issues.length > 0) return { ok: false, issues };
  const vars =
    options.outputs === undefined
      ? compiled.resolved.vars.filter((v) => v.kind !== "parameter")
      : picked;
  const every = Math.max(1, Math.floor(options.every ?? 1));
  const run = compiled.start(options.method);
  const times: number[] = [];
  const columns = vars.map(() => [] as number[]);
  const record = () => {
    times.push(run.time);
    vars.forEach((v, i) => {
      (columns[i] as number[]).push(
        v.kind === "stock" ? run.stock(v.slot) : run.runtime.value(v.slot),
      );
    });
  };
  record();
  const next = new Float64Array(compiled.resolved.stateSize);
  for (let k = 1; k <= compiled.steps; k++) {
    run.prepare(next);
    run.commit(next);
    const bad = run.nonFinite();
    if (bad !== undefined) {
      const where = compiled.resolved.vars[bad]?.name ?? "a delay";
      return {
        ok: false,
        issues: [
          {
            code: "non_finite",
            path: compiled.resolved.vars[bad]?.path ?? "delays",
            message: `${where} became ${run.stock(bad)} at time ${run.time}; check divisions and the step size`,
          },
        ],
      };
    }
    if (k % every === 0 || k === compiled.steps) record();
  }
  const series = Object.fromEntries(vars.map((v, i) => [v.name, columns[i] as number[]]));
  const final = Object.fromEntries(
    vars.map((v, i) => [v.name, (columns[i] as number[]).at(-1) as number]),
  );
  return {
    ok: true,
    result: {
      method: run.method,
      dt: compiled.model.time.dt,
      steps: compiled.steps,
      times,
      series,
      final,
    },
  };
}
