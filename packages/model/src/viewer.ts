import type {
  ParameterPatch,
  Project,
  ScenarioRef,
  ValidationIssue,
  ViewerParameter,
  ViewerParameterId,
} from "@torvel/contracts";
import { viewerParameterApplies } from "@torvel/contracts";
import { error } from "./issues.ts";
import { applyPatches, applyScenario, fieldValue } from "./scenario.ts";

/** A viewer's values, per scenario. Built only from checked input (see the viewer commands). */
export type ViewerValues = ReadonlyMap<ScenarioRef, ReadonlyMap<ViewerParameterId, number>>;

export type ViewerProjectResult =
  | { readonly ok: true; readonly project: Project }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

const parameters = (project: Project): readonly ViewerParameter[] => project.viewerParameters ?? [];

/** The parameter's value in `scenario` as saved (scenario patches applied), if it is a number. */
export function viewerParameterValue(
  project: Project,
  parameter: ViewerParameter,
  scenario: ScenarioRef,
): number | null {
  const applied = applyScenario(project, scenario);
  if (!applied.ok) return null;
  const v = fieldValue(applied.model, parameter.objectId, parameter.path);
  return typeof v === "number" ? v : null;
}

/**
 * Whether `scenario` sets the parameter's field itself (a patch on that path or a part of it
 * holding it), so its saved value there is the scenario's, not the project's.
 */
export function scenarioSetsParameter(
  project: Project,
  parameter: ViewerParameter,
  scenario: ScenarioRef,
): boolean {
  if (scenario === "baseline") return false;
  const patches = project.scenarios.find((s) => s.id === scenario)?.patches ?? [];
  return patches.some(
    (patch) =>
      patch.objectId === parameter.objectId &&
      patch.path.length <= parameter.path.length &&
      patch.path.every((key, i) => parameter.path[i] === key),
  );
}

/**
 * Checks the project's viewer parameters: unique ids, known scenarios and objects, a number at
 * each path in every scenario it applies to, and bounds the model accepts at both ends, so a
 * viewer can never set a value that makes the model invalid.
 */
export function validateViewerParameters(project: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const known = new Set<string>(["baseline", ...project.scenarios.map((s) => s.id)]);
  const seen = new Set<string>();
  parameters(project).forEach((p, i) => {
    const at = { objectId: p.objectId, path: ["viewerParameters", i] };
    if (seen.has(p.id)) issues.push(error("duplicate_id", `Viewer parameter "${p.id}" twice`, at));
    seen.add(p.id);
    for (const s of p.scenarios ?? []) {
      if (!known.has(s))
        issues.push(
          error("unknown_reference", `Viewer parameter "${p.id}": no scenario "${s}"`, at),
        );
    }
    if (!project.model.objects.some((o) => o.id === p.objectId)) {
      issues.push(
        error("unknown_reference", `Viewer parameter "${p.id}": no object "${p.objectId}"`, at),
      );
      return;
    }
    for (const scenario of known) {
      if (!viewerParameterApplies(p, scenario as ScenarioRef)) continue;
      const applied = applyScenario(project, scenario as ScenarioRef);
      if (!applied.ok) continue;
      if (typeof fieldValue(applied.model, p.objectId, p.path) !== "number") {
        issues.push(
          error("schema", `Viewer parameter "${p.id}": ${p.path.join(".")} is not a number`, at),
        );
        return;
      }
      for (const value of [p.range.min, p.range.max]) {
        const patched = applyPatches(applied.model, [{ ...p, value }]);
        if (!patched.ok) {
          issues.push(
            error(
              "schema",
              `Viewer parameter "${p.id}": the model rejects ${value} (${patched.issues[0]?.message ?? "invalid"}); narrow the range`,
              at,
            ),
          );
          return;
        }
      }
    }
  });
  return issues;
}

/**
 * The project a viewer's runs and experiments use: the saved project with the viewer's values
 * applied per scenario. A baseline value is written into the model, and every other scenario
 * first restores the saved baseline value, so a change to one scenario never leaks into another.
 * The saved project is never mutated.
 */
export function withViewerValues(project: Project, values: ViewerValues): ViewerProjectResult {
  const byId = new Map(parameters(project).map((p) => [p.id as string, p]));
  const patchesFor = (scenario: ScenarioRef): ParameterPatch[] =>
    [...(values.get(scenario) ?? new Map<ViewerParameterId, number>())].flatMap(([id, value]) => {
      const p = byId.get(id);
      return p ? [{ objectId: p.objectId, path: [...p.path], value }] : [];
    });
  const base = patchesFor("baseline");
  const model = applyPatches(project.model, base);
  if (!model.ok) return model;
  // Validation guarantees a number at every path a baseline value was set at.
  const restore = base.map((p) => ({
    ...p,
    value: fieldValue(project.model, p.objectId, p.path) as ParameterPatch["value"],
  }));
  const scenarios = project.scenarios.map((s) => ({
    ...s,
    patches: [...restore, ...s.patches, ...patchesFor(s.id)],
  }));
  return { ok: true, project: { ...project, model: model.model, scenarios } };
}
