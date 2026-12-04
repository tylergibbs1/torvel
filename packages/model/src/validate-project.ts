import type { Layout, Project, ValidationIssue } from "@torvel/contracts";
import { resolveRunSettings } from "./run-settings.ts";
import { applyScenario } from "./scenario.ts";
import { validateModel } from "./validate-model.ts";
import { validateViewerParameters } from "./viewer.ts";

export interface ValidationReport {
  /** True when there are no errors (warnings allowed). */
  readonly ok: boolean;
  readonly issues: readonly ValidationIssue[];
}

/**
 * Validates the baseline model, run settings, optional layout, and every
 * scenario. Scenario issues are reported only when the baseline lacks them.
 */
export function validateProject(
  project: Project,
  options: { layout?: Layout } = {},
): ValidationReport {
  const issues: ValidationIssue[] = [...validateModel(project.model, options.layout)];
  const settings = resolveRunSettings(project.runSettings);
  if (!settings.ok) issues.push(...settings.issues);
  const baselineMessages = new Set(issues.map((i) => i.message));
  for (const s of project.scenarios) {
    const applied = applyScenario(project, s.id);
    const scenarioIssues = applied.ok
      ? validateModel(applied.model, options.layout)
      : applied.issues;
    for (const i of scenarioIssues) {
      if (i.severity === "error" && !baselineMessages.has(i.message)) {
        issues.push({
          ...i,
          message: i.message.startsWith("Scenario")
            ? i.message
            : `Scenario "${s.id}": ${i.message}`,
        });
      }
    }
  }
  issues.push(...validateViewerParameters(project));
  return { ok: !issues.some((i) => i.severity === "error"), issues };
}
