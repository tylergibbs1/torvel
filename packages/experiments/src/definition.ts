import { ExperimentDefinition, type ValidationIssue } from "@unbuilt/contracts";

export type DefinitionResult =
  | { readonly ok: true; readonly definition: ExperimentDefinition }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** Parses untrusted input (file, command, IPC) into an experiment definition. */
export function parseExperimentDefinition(input: unknown): DefinitionResult {
  const parsed = ExperimentDefinition.safeParse(input);
  if (parsed.success) return { ok: true, definition: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((i) => {
      const path = i.path.map((p) => (typeof p === "symbol" ? String(p) : p));
      return {
        severity: "error",
        code: "schema",
        message: `${path.join(".") || "(root)"}: ${i.message}`,
        path,
      };
    }),
  };
}
