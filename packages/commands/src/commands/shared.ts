import { OBJECT_KIND_LABELS, type ObjectKind, ValidationIssue } from "@unbuilt/contracts";
import { validateProject } from "@unbuilt/model";
import type { ProjectFiles } from "@unbuilt/persistence";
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
  const report = validateProject(files.project, { layout: files.layout });
  return {
    ok: report.ok,
    errors: report.issues.filter((i) => i.severity === "error").length,
    warnings: report.issues.filter((i) => i.severity === "warning").length,
    issues: report.issues.slice(0, MAX_ISSUES),
  };
}

export const kindLabel = (kind: ObjectKind) => OBJECT_KIND_LABELS[kind].label;

export function currentFiles(session: Session): ProjectFiles {
  return session.requireDoc().files;
}

export const DiscardUnsaved = z
  .boolean()
  .default(false)
  .describe("Replace the open project even if it has unsaved changes.");
