import {
  AttributeValue,
  ObjectId,
  PositiveDuration,
  ScenarioRef,
  Seed,
  TorvelError,
} from "@torvel/contracts";
import {
  asksPolicy,
  createSimulation,
  type DecisionPoint,
  type DecisionSimulation,
} from "@torvel/engine";
import { planRun } from "@torvel/model";
import { z } from "zod";
import { defineCommand, needsProject } from "../command.ts";
import type { Session } from "../session.ts";

const MS_PER_HOUR = 3_600_000;

interface Env {
  readonly sim: DecisionSimulation;
  readonly horizonMs: number;
  point: DecisionPoint | null;
  steps: number;
  completed: number;
}

/** Open environments per session, by id. Only the last few are kept. */
const open = new WeakMap<Session, Map<string, Env>>();
const MAX_OPEN = 8;
let nextId = 1;

const Observation = z
  .object({
    timeSeconds: z.number(),
    kind: z
      .enum(["route", "dispatch"])
      .describe("route: an external router picks a target; dispatch: a fleet picks a vehicle."),
    decisionPoint: ObjectId.describe("The external router, or the fleet, asking."),
    entity: z
      .object({
        id: z.number().int(),
        type: z.string(),
        attributes: z.record(z.string(), AttributeValue),
      })
      .strict(),
    options: z
      .array(
        z
          .object({
            objectId: ObjectId,
            load: z
              .number()
              .int()
              .describe("Entities inside the target (a queue adds its station)."),
            canAccept: z
              .boolean()
              .describe(
                "The target has room now, or the vehicle is free (a busy one takes the job next).",
              ),
            vehicle: z.number().int().optional().describe("Dispatch: the vehicle's number."),
            travelSeconds: z
              .number()
              .nullable()
              .optional()
              .describe("Dispatch: empty drive time to the pickup; null while it is busy."),
          })
          .strict(),
      )
      .describe(
        "Targets in rule order, or the fleet's vehicles; the action is an index into this list.",
      ),
    wip: z.number().int().describe("Entities in the system now."),
  })
  .strict();

const StepOutput = z
  .object({
    envId: z.string(),
    observation: Observation.nullable().describe("null once the episode is done."),
    reward: z.number().describe("Entities that left through sinks since the previous observation."),
    done: z.boolean().describe("The horizon was reached; call env.reset for a new episode."),
    info: z
      .object({
        step: z.number().int(),
        completed: z.number().int().describe("Entities completed so far this episode."),
        throughputPerHour: z.number().nullable().describe("completed ÷ horizon, when done."),
      })
      .strict(),
  })
  .strict();

function observe(env: Env, envId: string, reward: number) {
  const p = env.point;
  const done = p === null;
  return {
    envId,
    observation: done
      ? null
      : {
          timeSeconds: env.sim.now / 1000,
          kind: p.kind,
          decisionPoint: p.routerId,
          entity: { id: p.entity.id, type: p.entity.type, attributes: { ...p.entity.attributes } },
          options: p.options.map((o) => ({ ...o })),
          wip: env.sim.snapshot().entities.length,
        },
    reward,
    done,
    info: {
      step: env.steps,
      completed: env.completed,
      throughputPerHour: done ? env.completed / (env.horizonMs / MS_PER_HOUR) : null,
    },
  };
}

function advance(env: Env): number {
  env.point = env.sim.nextDecision();
  const reward = env.sim.completedTotal - env.completed;
  env.completed = env.sim.completedTotal;
  return reward;
}

export const envReset = defineCommand({
  name: "env.reset",
  title: "Reset environment",
  use: "Use to train or test a routing or dispatch policy: start an episode that stops at every external router or fleet decision.",
  description:
    'Starts a Gym-style episode of one scenario: one replication from time 0 with this seed (no warm-up), run until the first external router (rule kind "external") needs a target or a fleet with dispatch kind "external" needs a vehicle, and returns that observation. Answer with env.step. The same seed and the same actions give the same episode. Ordinary runs route external routers round-robin and dispatch external fleets to the nearest idle vehicle.',
  scope: "run",
  effects: { destructive: false, idempotent: false, openWorld: false },
  ui: { label: "Reset Environment", icon: "play" },
  enabled: needsProject,
  input: {
    scenario: ScenarioRef.default("baseline"),
    seed: Seed.default(1),
    horizon: PositiveDuration.optional().describe("Episode length; default the project's horizon."),
  },
  output: StepOutput,
  examples: [{ title: "Episode of 8 hours", input: { seed: 3, horizon: { value: 8, unit: "h" } } }],
  handler: (input, { session }) => {
    const { project, layout } = session.runFiles();
    const settings = {
      ...project.runSettings,
      warmup: { value: 0, unit: "s" as const },
      ...(input.horizon ? { horizon: input.horizon } : {}),
    };
    const planned = planRun(project, { scenario: input.scenario, settings, layout });
    if (!planned.ok) {
      throw new TorvelError(
        "validation_failed",
        `Cannot run "${input.scenario}": ${planned.issues[0]?.message}`,
        planned.issues,
      );
    }
    const model = planned.plan.engineModel;
    if (!model.nodes.some(asksPolicy)) {
      throw new TorvelError(
        "invalid_input",
        'The model has no decision point: give a router the rule {kind: "external", to: [...]}, or a fleet dispatch {kind: "external"}, first.',
      );
    }
    const horizonMs = planned.plan.settings.horizon;
    const sim = createSimulation(model, { seed: input.seed, horizon: horizonMs, decisions: true });
    const env: Env = { sim, horizonMs, point: null, steps: 0, completed: 0 };
    const envs = open.get(session) ?? new Map<string, Env>();
    open.set(session, envs);
    const envId = `env_${nextId++}`;
    envs.set(envId, env);
    for (const old of envs.keys()) if (envs.size > MAX_OPEN) envs.delete(old);
    return observe(env, envId, advance(env));
  },
});

export const envStep = defineCommand({
  name: "env.step",
  title: "Step environment",
  use: "Use after env.reset to send the policy's choice and get the next decision.",
  description:
    "Sends the waiting entity to options[action] of the last observation (a target, or a vehicle: a busy one takes the job when it is free), runs to the next decision and returns it with the reward since the previous one (entities completed). After done, start again with env.reset.",
  scope: "run",
  effects: { destructive: false, idempotent: false, openWorld: false },
  ui: { label: "Step Environment", icon: "step-forward" },
  input: {
    envId: z.string().describe("From env.reset."),
    action: z.number().int().nonnegative().describe("Index into the observation's options."),
  },
  output: StepOutput,
  examples: [{ title: "Send to the first option", input: { envId: "env_1", action: 0 } }],
  handler: (input, { session }) => {
    const env = open.get(session)?.get(input.envId);
    if (env === undefined)
      throw new TorvelError(
        "not_found",
        `No environment ${input.envId}; start one with env.reset.`,
      );
    if (env.point === null)
      throw new TorvelError(
        "invalid_input",
        "The episode is done; start a new one with env.reset.",
      );
    env.sim.decide(input.action);
    env.steps++;
    return observe(env, input.envId, advance(env));
  },
});
