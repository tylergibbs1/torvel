import { OBJECT_KIND_LABELS, type ObjectKind, ValidationIssue } from "@torvel/contracts";
import { validateProject } from "@torvel/model";
import type { ProjectFiles } from "@torvel/persistence";
import { z } from "zod";
import type { Session } from "../session.ts";

export const ValidationSummary = z
  .object({
    ok: z.boolean(),
    errors: z.number().int().nonnegative(),
    warnings: z.number().int().nonnegative(),
    issues: z.array(ValidationIssue),
  })
  .strict();
export type ValidationSummary = z.infer<typeof ValidationSummary>;

const MAX_ISSUES = 200;

export function validationSummary(files: ProjectFiles): ValidationSummary {
  const issues = allIssues(files);
  return {
    ok: !issues.some((i) => i.severity === "error"),
    errors: issues.filter((i) => i.severity === "error").length,
    warnings: issues.filter((i) => i.severity === "warning").length,
    issues: issues.slice(0, MAX_ISSUES),
  };
}

/** Every validation issue of the model, run settings, layout and scenarios, uncapped. */
export function allIssues(files: ProjectFiles): ValidationIssue[] {
  return [...validateProject(files.project, { layout: files.layout }).issues];
}

export const kindLabel = (kind: ObjectKind) => OBJECT_KIND_LABELS[kind].label;

export function currentFiles(session: Session): ProjectFiles {
  return session.requireDoc().files;
}

export const DiscardUnsaved = z
  .boolean()
  .default(false)
  .describe("Replace the open project even if it has unsaved changes.");

/**
 * How much a read returns. Agents get "concise" (agentDefaults); the GUI keeps
 * "detailed", the shape it always had, by omitting the field.
 */
export const ResponseFormat = z
  .enum(["concise", "detailed"])
  .optional()
  .describe(
    '"concise": the fields needed to decide the next step, numbers rounded to 4 significant digits. "detailed": everything, for follow-up analysis.',
  );
export type ResponseFormat = z.infer<typeof ResponseFormat>;
