import {
  AbmIssue,
  AbmLivelockError,
  AbmModel,
  type AbmModelInput,
  simulateAbm,
  validateAbm,
} from "@torvel/abm";
import { TorvelError } from "@torvel/contracts";
import { z } from "zod";
import { defineCommand } from "../command.ts";

/** An invented outbreak among 200 fully mixed people. */
const OUTBREAK: AbmModelInput = {
  name: "Outbreak",
  time: { units: "day", stop: 100, sampleEvery: 10 },
  agentTypes: [
    {
      name: "person",
      states: ["S", "I", "R"],
      initial: "S",
      transitions: [
        { from: "S", to: "I", trigger: { kind: "message", message: "infect" } },
        {
          from: "I",
          trigger: { kind: "rate", rate: 0.3 },
          actions: [{ kind: "send", message: "infect", to: "randomAgent" }],
        },
        { from: "I", to: "R", trigger: { kind: "rate", rate: 0.1 } },
      ],
    },
  ],
  populations: [
    { type: "person", count: 195 },
    { type: "person", count: 5, state: "I" },
  ],
};

export const abmValidate = defineCommand({
  name: "abm.validate",
  title: "Check agent-based model",
  use: "Use before abm.run to list every problem in an agent-based model at once (states, variables, environment).",
  description:
    "Checks an agent-based model: every state, variable, agent type and message target it names exists, actions and conditions suit the environment (neighbours need a grid, continuous space or network; move needs a grid or continuous space), condition transitions change state, and sampleEvery divides stop. ok is true when there are no issues.",
  scope: "read",
  ui: { label: "Check Agent Model", icon: "check" },
  input: { model: AbmModel },
  output: z
    .object({ ok: z.boolean(), issues: z.array(AbmIssue), agents: z.number().int() })
    .strict(),
  examples: [{ title: "Outbreak", input: { model: OUTBREAK } }],
  handler: ({ model }) => {
    const issues = validateAbm(model);
    return {
      ok: issues.length === 0,
      issues,
      agents: model.populations.reduce((n, p) => n + p.count, 0),
    };
  },
});

/** `{ [agentType]: { [state]: value } }`. */
const ByState = <T extends z.ZodType>(value: T) =>
  z.record(z.string(), z.record(z.string(), value));
const Counts = ByState(z.number());

export const abmRun = defineCommand({
  name: "abm.run",
  title: "Run agent-based model",
  use: "Use to simulate an agent-based model for one or more seeds and read state counts over time.",
  description:
    "Runs the model once per replication (seeds seed, seed + 1, ...). Each run reports final agents and agent-time per agent type, then state, transitions, messages and a hash that is equal exactly when two runs are identical. mean averages the final counts over runs; first gives the first run's counts at every sample time (the count just before that instant). agents: true adds every agent's final state, variables and position to the first run. Fails with validation_failed when the model does not check, and livelock when condition transitions never settle.",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: false },
  ui: { label: "Run Agent Model", icon: "play" },
  input: {
    model: AbmModel,
    seed: z.number().int().min(0).max(4_294_967_295).default(1),
    replications: z.number().int().min(1).max(200).default(1),
    agents: z.boolean().default(false),
  },
  output: z
    .object({
      runs: z.array(
        z
          .object({
            seed: z.number().int(),
            final: Counts,
            timeInState: Counts,
            transitions: z.number().int(),
            messages: z.object({ sent: z.number(), delivered: z.number(), dropped: z.number() }),
            hash: z.string(),
          })
          .strict(),
      ),
      mean: Counts,
      first: z.object({
        times: z.array(z.number()),
        counts: ByState(z.array(z.number())),
      }),
      agents: z
        .array(
          z.object({
            id: z.string(),
            type: z.string(),
            state: z.string(),
            variables: z.record(z.string(), z.number()),
            position: z.array(z.number()).nullable(),
          }),
        )
        .optional(),
    })
    .strict(),
  examples: [{ title: "Outbreak, 5 seeds", input: { model: OUTBREAK, replications: 5 } }],
  handler: (input) => {
    const issues = validateAbm(input.model);
    if (issues.length > 0) {
      const shown = issues.slice(0, 10).map((i) => `${i.path}: ${i.message}`);
      throw new TorvelError(
        "validation_failed",
        `The model has ${issues.length} problem(s): ${shown.join("; ")}`,
      );
    }
    const results = Array.from({ length: input.replications }, (_, k) => {
      try {
        return simulateAbm(input.model, { seed: input.seed + k, agents: input.agents && k === 0 });
      } catch (err) {
        if (err instanceof AbmLivelockError) throw new TorvelError("livelock", err.message);
        throw err;
      }
    });
    const first = results[0] as (typeof results)[number];
    const mean = Object.fromEntries(
      Object.entries(first.final).map(([type, states]) => [
        type,
        Object.fromEntries(
          Object.keys(states).map((state) => [
            state,
            results.reduce((s, r) => s + (r.final[type]?.[state] ?? 0), 0) / results.length,
          ]),
        ),
      ]),
    );
    return {
      runs: results.map((r) => ({
        seed: r.seed,
        final: r.final,
        timeInState: r.timeInState,
        transitions: r.transitions,
        messages: r.messages,
        hash: r.hash,
      })),
      mean,
      first: { times: first.times, counts: first.counts },
      ...(first.agents === undefined
        ? {}
        : { agents: first.agents.map((a) => ({ ...a, position: a.position && [...a.position] })) }),
    };
  },
});
