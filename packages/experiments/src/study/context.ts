import type { StudyAnalysis, StudyDefinition, StudyMethod, StudyPoint } from "@torvel/contracts";
import { decode } from "./design.ts";
import type { PointRunner } from "./runner.ts";
import type { UnitPoint } from "./types.ts";

/** What a study method works with: its definition, the runner and the tracked metric keys. */
export interface BaseContext {
  readonly definition: StudyDefinition;
  readonly runner: PointRunner;
  /** Tracked metric keys: the method's own (objective, constraints, targets) first, then `metrics`. */
  readonly keys: readonly string[];
}

/** The context of one method, its definition narrowed to that method. */
export interface StudyContext<K extends StudyMethod["kind"]> extends BaseContext {
  readonly definition: StudyDefinition & { readonly method: Extract<StudyMethod, { kind: K }> };
}

/** A method's finding, before it is stored with the experiment result. */
export interface MethodOutcome {
  readonly analysis: StudyAnalysis;
  readonly statement: string;
  readonly references: readonly string[];
}

/** Runs the unit-cube points (each `replications` replications) and returns their arms. */
export async function runPoints(
  ctx: BaseContext,
  points: readonly UnitPoint[],
  depth = ctx.definition.replications,
): Promise<number[]> {
  const arms = points.map((p) =>
    ctx.runner.armFor(ctx.definition.factors, decode(ctx.definition.factors, p)),
  );
  await ctx.runner.run(arms, 0, depth);
  return arms;
}

/** The design points of these arms, for the analysis. */
export function studyPointsOf(ctx: BaseContext, arms: readonly number[]): StudyPoint[] {
  return [...new Set(arms)].map((a) => ({
    arm: (ctx.runner.arms[a] as { id: StudyPoint["arm"] }).id,
    values: { ...(ctx.runner.values[a] ?? {}) },
  }));
}

/** 4 significant digits, for statements. */
export const fmt = (x: number) =>
  Number.isInteger(x) ? String(x) : Number(x.toPrecision(4)).toString();
