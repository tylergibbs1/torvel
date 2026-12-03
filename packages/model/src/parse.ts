import { Layout, Project, type ValidationIssue } from "@unbuilt/contracts";
import { schemaIssues } from "./issues.ts";

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** Boundary parse of untrusted `project.json` content. */
export function parseProject(input: unknown): ParseResult<Project> {
  const r = Project.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  const objects = (input as { model?: { objects?: { id?: unknown }[] } } | null)?.model?.objects;
  return {
    ok: false,
    issues: schemaIssues(r.error, [], (path) => {
      const i = path[2];
      if (path[0] !== "model" || path[1] !== "objects" || typeof i !== "number") return undefined;
      const id = Array.isArray(objects) ? objects[i]?.id : undefined;
      return typeof id === "string" ? id : undefined;
    }),
  };
}

/** Boundary parse of untrusted `layout.json` content. */
export function parseLayout(input: unknown): ParseResult<Layout> {
  const r = Layout.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, issues: schemaIssues(r.error) };
}
