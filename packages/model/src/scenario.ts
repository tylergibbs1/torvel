import { Model, type Project, type ScenarioRef, type ValidationIssue } from "@torvel/contracts";
import { error, schemaIssues } from "./issues.ts";

export type ScenarioResult =
  | { readonly ok: true; readonly model: Model }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** What the base model is called wherever a scenario name is shown. */
export const BASE_SCENARIO_NAME = "Baseline";

/**
 * The one name a scenario is shown by, everywhere: the toolbar, Experiments, Results, the CLI and
 * MCP. The base model is {@link BASE_SCENARIO_NAME}; an unknown ref falls back to itself.
 */
export function scenarioName(project: Pick<Project, "scenarios">, ref: ScenarioRef): string {
  if (ref === "baseline") return BASE_SCENARIO_NAME;
  return project.scenarios.find((s) => s.id === ref)?.name ?? ref;
}

/**
 * The model a scenario describes: the baseline with the scenario's patches
 * applied to a copy and parsed again. The project itself is never mutated.
 */
export function applyScenario(project: Project, ref: ScenarioRef): ScenarioResult {
  if (ref === "baseline") return { ok: true, model: project.model };
  const index = project.scenarios.findIndex((s) => s.id === ref);
  const scenario = project.scenarios[index];
  if (scenario === undefined) {
    return { ok: false, issues: [error("unknown_reference", `Unknown scenario "${ref}"`)] };
  }
  const draft = structuredCloneJson(project.model);
  const issues: ValidationIssue[] = [];
  scenario.patches.forEach((patch, p) => {
    const at = ["scenarios", index, "patches", p];
    const objIndex = draft.objects.findIndex((o) => o.id === patch.objectId);
    const target = draft.objects[objIndex];
    if (target === undefined) {
      issues.push(
        error("unknown_reference", `Scenario "${ref}" patches unknown object "${patch.objectId}"`, {
          objectId: patch.objectId,
          path: at,
        }),
      );
      return;
    }
    setPath(target as unknown as Record<string, unknown>, patch.path, patch.value);
  });
  if (issues.length > 0) return { ok: false, issues };
  const parsed = Model.safeParse(draft);
  if (!parsed.success) {
    return {
      ok: false,
      issues: schemaIssues(parsed.error, ["scenarios", index, "model"], (path) => {
        const i = path[1];
        return path[0] === "objects" && typeof i === "number" ? draft.objects[i]?.id : undefined;
      }).map((issue) => ({ ...issue, message: `Scenario "${ref}": ${issue.message}` })),
    };
  }
  return { ok: true, model: parsed.data };
}

/** A patch's target and value, as scenarios and viewer parameters both name one. */
export interface FieldPatch {
  readonly objectId: string;
  readonly path: readonly string[];
  readonly value: unknown;
}

/** `model` with `patches` applied to a copy and parsed again; `model` is never mutated. */
export function applyPatches(model: Model, patches: readonly FieldPatch[]): ScenarioResult {
  const draft = structuredCloneJson(model);
  for (const patch of patches) {
    const target = draft.objects.find((o) => o.id === patch.objectId);
    if (target === undefined) {
      return {
        ok: false,
        issues: [
          error("unknown_reference", `Unknown object "${patch.objectId}"`, {
            objectId: patch.objectId,
          }),
        ],
      };
    }
    setPath(target as unknown as Record<string, unknown>, patch.path, patch.value);
  }
  const parsed = Model.safeParse(draft);
  return parsed.success
    ? { ok: true, model: parsed.data }
    : { ok: false, issues: schemaIssues(parsed.error, ["model"]) };
}

/** The value at `path` in one object of `model`, or undefined where there is none. */
export function fieldValue(model: Model, objectId: string, path: readonly string[]): unknown {
  let cur: unknown = model.objects.find((o) => o.id === objectId);
  for (const key of path) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

function structuredCloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function setPath(target: Record<string, unknown>, path: readonly string[], value: unknown): void {
  let cur: Record<string, unknown> = target;
  for (const key of path.slice(0, -1)) {
    const next = cur[key];
    if (typeof next !== "object" || next === null) {
      const created: Record<string, unknown> = {};
      cur[key] = created;
      cur = created;
    } else cur = next as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  if (last !== undefined) cur[last] = value;
}
