import { UnbuiltError } from "@unbuilt/contracts";
import { z } from "zod";

/**
 * A script is a JSON list of commands run in one session, in order, stopping
 * at the first failure. `{"$ref": "<step>.<path>"}` anywhere in an input is
 * replaced by a value from an earlier step's output, e.g. `{"$ref": "2.runId"}`.
 */
export const Script = z.union([
  z.array(z.object({ command: z.string(), input: z.unknown().optional() }).strict()),
  z
    .object({
      project: z.string().optional(),
      steps: z.array(z.object({ command: z.string(), input: z.unknown().optional() }).strict()),
    })
    .strict(),
]);
export type Script = z.infer<typeof Script>;

export function scriptSteps(script: Script) {
  return Array.isArray(script) ? { project: undefined, steps: script } : script;
}

export function resolveRefs(input: unknown, outputs: readonly unknown[]): unknown {
  if (Array.isArray(input)) return input.map((v) => resolveRefs(v, outputs));
  if (typeof input !== "object" || input === null) return input;
  const keys = Object.keys(input);
  const ref = (input as { $ref?: unknown }).$ref;
  if (keys.length === 1 && typeof ref === "string") {
    const [step, ...path] = ref.split(".");
    let cur: unknown = outputs[Number(step)];
    for (const key of path) cur = (cur as Record<string, unknown> | undefined)?.[key];
    if (cur === undefined)
      throw new UnbuiltError("invalid_input", `Script reference ${ref} is undefined`);
    return cur;
  }
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, resolveRefs(v, outputs)]));
}
