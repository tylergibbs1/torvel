import { checkUnits } from "./check-units.ts";
import { canonical } from "./expr.ts";
import { Integrator } from "./integrate.ts";
import { type Resolved, resolveModel, type Var } from "./resolve.ts";
import { InitialLoopError, SdRuntime } from "./runtime.ts";
import type { SdIssue, SdMethod, SdModel } from "./schema.ts";

/** A model that passed every check, ready to integrate. */
export interface CompiledSd {
  readonly model: SdModel;
  readonly resolved: Resolved;
  /** Whole steps from start to stop. */
  readonly steps: number;
  /** A fresh integrator at the initial state. */
  start(method?: SdMethod): Integrator;
  /** The variable a name means (case-insensitive, spaces equal underscores). */
  variable(name: string): Var | undefined;
}

export type CompileResult =
  | { readonly ok: true; readonly compiled: CompiledSd }
  | { readonly ok: false; readonly issues: readonly SdIssue[] };

/** Whole steps in [start, stop], or undefined when dt does not divide the run. */
function stepCount(model: SdModel): number | undefined {
  const { start, stop, dt } = model.time;
  const steps = Math.round((stop - start) / dt);
  const err = Math.abs(start + steps * dt - stop);
  return err <= 1e-9 * Math.max(1, Math.abs(stop - start)) ? steps : undefined;
}

/** Replaces parameter values; names that are not parameters are issues. */
function withOverrides(
  model: SdModel,
  overrides: Readonly<Record<string, number>>,
  issues: SdIssue[],
): SdModel {
  const byKey = new Map(model.parameters.map((p) => [canonical(p.name), p]));
  const values = new Map<string, number>();
  for (const [name, value] of Object.entries(overrides)) {
    if (!byKey.has(canonical(name))) {
      const known = model.parameters.map((p) => p.name).join(", ") || "none";
      issues.push({
        code: "unknown_name",
        path: `overrides.${name}`,
        message: `${name} is not a parameter (parameters: ${known})`,
      });
    }
    values.set(canonical(name), value);
  }
  return {
    ...model,
    parameters: model.parameters.map((p) => ({
      ...p,
      value: values.get(canonical(p.name)) ?? p.value,
    })),
  };
}

/** Checks a parsed model (names, calls, loops, units, time) and prepares it to run. */
export function compileSd(
  input: SdModel,
  overrides: Readonly<Record<string, number>> = {},
): CompileResult {
  const issues: SdIssue[] = [];
  const model = withOverrides(input, overrides, issues);
  const steps = stepCount(model);
  if (steps === undefined) {
    issues.push({
      code: "time",
      path: "time.dt",
      message: `dt ${model.time.dt} does not divide stop − start (${model.time.stop - model.time.start})`,
    });
  }
  const resolved = resolveModel(model);
  if (!resolved.ok) return { ok: false, issues: [...issues, ...resolved.issues] };
  issues.push(...checkUnits(resolved.resolved, model.time.units));
  if (issues.length > 0 || steps === undefined) return { ok: false, issues };

  const r = resolved.resolved;
  const clock = { start: model.time.start, stop: model.time.stop, dt: model.time.dt };
  const runtime = () => new SdRuntime(r, clock);
  try {
    runtime().initialState();
  } catch (err) {
    if (!(err instanceof InitialLoopError)) throw err;
    return { ok: false, issues: [{ code: "initial_loop", path: err.path, message: err.message }] };
  }
  return {
    ok: true,
    compiled: {
      model,
      resolved: r,
      steps,
      start: (method = model.method) => new Integrator(runtime(), method),
      variable: (name) => r.byKey.get(canonical(name)),
    },
  };
}
