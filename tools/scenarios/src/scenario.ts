import { SCOPES } from "@torvel/commands";
import { ErrorCode } from "@torvel/contracts";
import { z } from "zod";

/**
 * A scenario file: open a sample, run commands through the registry as the GUI,
 * an agent or a second agent, and check each reply. Values in `input` may be
 * `$revision` (the session's revision when the step runs) or `$<save>.<path>`
 * (a field of an earlier step's output). Expected outputs match partially:
 * objects by the keys given, arrays element by element; a leaf may be a matcher
 * (`{"$approx": n, "rel": 0.01}`, `{"$between": [lo, hi]}`, `{"$exists": true}`).
 */

const Name = z.string().regex(/^[a-z][a-z0-9-]*$/, "lowercase words joined by hyphens");

const Expect = z.union([
  z.object({ output: z.unknown().optional() }).strict(),
  z.object({ error: ErrorCode, applied: z.boolean().optional() }).strict(),
]);

const Step = z
  .object({
    /** Who sends the command: the GUI, the agent under test, or another agent. */
    as: z.enum(["gui", "agent", "colleague"]).default("agent"),
    command: z.string().regex(/^[a-z_]+(\.[a-z_]+)+$/, "a dotted command id"),
    input: z.record(z.string(), z.unknown()).default({}),
    save: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/)
      .optional(),
    expect: Expect.default({}),
  })
  .strict();

export const Scenario = z
  .object({
    name: Name,
    about: z.string().min(1),
    /** Where it came from, e.g. an agent-eval task id. */
    from: z.string().optional(),
    sample: z.string().min(1),
    /** Scopes the agent holds (read is always granted). */
    grant: z.array(z.enum(SCOPES)).default([]),
    steps: z.array(Step).min(1),
  })
  .strict();

export type Scenario = z.infer<typeof Scenario>;
export type Step = Scenario["steps"][number];

/** Parses a scenario file's JSON; the name must match the file. */
export function parseScenario(json: unknown, file: string): Scenario {
  const parsed = Scenario.safeParse(json);
  if (!parsed.success) throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
  const base = file.replace(/^.*\//, "").replace(/\.json$/, "");
  if (parsed.data.name !== base) {
    throw new Error(`${file}: name "${parsed.data.name}" must match the file name "${base}"`);
  }
  return parsed.data;
}

/** Scenario name → why it is expected to fail until a fix lands. */
export const Pending = z.record(Name, z.string().min(1));
export type Pending = z.infer<typeof Pending>;

/** Entries in `now` that `before` did not have: the pending list may only shrink. */
export function addedPending(before: Pending, now: Pending): string[] {
  return Object.keys(now).filter((name) => !(name in before));
}
