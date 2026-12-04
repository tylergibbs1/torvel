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
