import { agentError } from "@torvel/commands";
import { type ErrorInfo, PositiveDuration, ScenarioRef, Seed } from "@torvel/contracts";
import { z } from "zod";

/** One request line of `torvel env`. */
const Request = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("reset"),
      seed: Seed.optional(),
      horizon: PositiveDuration.optional(),
      scenario: ScenarioRef.optional(),
    })
    .strict(),
  z.object({ op: z.literal("step"), action: z.number().int().nonnegative() }).strict(),
]);

type Outcome = { ok: true; output: unknown } | { ok: false; error: ErrorInfo };

/**
 * `torvel env`: a JSON-lines loop over env.reset / env.step. Each stdin line is
 * {"op":"reset", seed?, horizon?, scenario?} or {"op":"step","action":n}; each
 * answer is one line, the command's output or {"error":{...}}. Steps go to the
 * episode of the last reset. Returns when stdin ends.
 */
export async function runEnv(
  lines: AsyncIterable<string> | Iterable<string>,
  call: (command: string, input: unknown) => Promise<Outcome>,
  out: (line: string) => void,
): Promise<void> {
  let envId: string | null = null;
  const reply = (o: Outcome) =>
    out(JSON.stringify(o.ok ? o.output : { error: agentError(o.error) }));
  for await (const raw of lines) {
    if (raw.trim() === "") continue;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      reply(bad(`Not JSON: ${raw.slice(0, 80)}`));
      continue;
    }
    const parsed = Request.safeParse(json);
    if (!parsed.success) {
      reply(
        bad(
          `Expected {"op":"reset",...} or {"op":"step","action":n}: ${parsed.error.issues[0]?.message}`,
        ),
      );
      continue;
    }
    const { op, ...input } = parsed.data;
    if (op === "step" && envId === null) {
      reply(bad('No episode yet: send {"op":"reset"} first.'));
      continue;
    }
    const outcome = await call(
      op === "reset" ? "env.reset" : "env.step",
      op === "reset" ? input : { ...input, envId },
    );
    if (outcome.ok && op === "reset") envId = (outcome.output as { envId: string }).envId;
    reply(outcome);
  }
}

function bad(message: string): Outcome {
  return { ok: false, error: { code: "invalid_input", message } };
}
