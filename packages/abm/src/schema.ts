import { ObjectId } from "@torvel/contracts";
import { TimeUnitName } from "@torvel/stepper";
import { z } from "zod";

/**
 * Agent-based models: populations of agents whose behaviour is a statechart (Harel
 * 1987) with timeout, rate, condition and message triggers, living in an environment
 * (Macal and North, "Tutorial on agent-based modelling and simulation", J. Simulation
 * 4(3), 2010). Every shape here is checked at the boundary; `validateAbm` then checks
 * the references between parts.
 */

const Name = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, "a name starts with a letter; then letters, digits or _");

const Quantity = z.discriminatedUnion("kind", [
  /** The agent's own variable. */
  z.object({ kind: z.literal("variable"), name: Name }).strict(),
  /** Neighbours (in `state`, if given): how many, or what share of all neighbours (0 with none). */
  z
    .object({
      kind: z.literal("neighbors"),
      state: Name.optional(),
      measure: z.enum(["count", "fraction"]).default("count"),
    })
    .strict(),
  /** Share of neighbours whose `variable` equals the agent's own (1 with no neighbours). */
  z.object({ kind: z.literal("similarNeighbors"), variable: Name }).strict(),
]);
export type Quantity = z.infer<typeof Quantity>;

const Comparison = z
  .object({
    quantity: Quantity,
    op: z.enum(["<", "<=", ">", ">=", "=", "!="]),
    value: z.number().finite(),
  })
  .strict();
export type Comparison = z.infer<typeof Comparison>;

/** Every comparison must hold. */
const Condition = z.array(Comparison).min(1);

const Trigger = z.discriminatedUnion("kind", [
  /** Fires `after` time units in the state, unless the guard is false then. */
  z
    .object({
      kind: z.literal("timeout"),
      after: z.number().finite().nonnegative(),
      guard: Condition.optional(),
    })
    .strict(),
  /** Fires after an exponential delay with mean 1/rate (per time unit). */
  z
    .object({
      kind: z.literal("rate"),
      rate: z.number().finite().positive(),
      guard: Condition.optional(),
    })
    .strict(),
  /** Fires in the condition phase as soon as `when` holds. */
  z.object({ kind: z.literal("condition"), when: Condition }).strict(),
  /** Fires when the agent receives `message` in this state. */
  z.object({ kind: z.literal("message"), message: Name, guard: Condition.optional() }).strict(),
]);
export type Trigger = z.infer<typeof Trigger>;

const Action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("set"), variable: Name, value: z.number().finite() }).strict(),
  z.object({ kind: z.literal("add"), variable: Name, value: z.number().finite() }).strict(),
  z
    .object({
      kind: z.literal("send"),
      message: Name,
      to: z.enum(["self", "neighbors", "randomNeighbor", "randomAgent", "all"]),
    })
    .strict(),
  /** Grid: jump to a random empty cell. Continuous: jump to a random position. */
  z.object({ kind: z.literal("move") }).strict(),
  /**
   * Hybrid runs only: one entity enters the process model at `source`, owned by this
   * agent. When it leaves through a sink the agent receives `onComplete` or `onScrap`.
   */
  z
    .object({
      kind: z.literal("release"),
      source: ObjectId,
      onComplete: Name.optional(),
      onScrap: Name.optional(),
    })
    .strict(),
]);
export type Action = z.infer<typeof Action>;
export type ReleaseAction = Extract<Action, { kind: "release" }>;

const Transition = z
  .object({
    from: Name,
    /** Omit for an internal transition: actions run and the state's timers keep running. */
    to: Name.optional(),
    trigger: Trigger,
    actions: z.array(Action).default([]),
  })
  .strict();
export type Transition = z.infer<typeof Transition>;

const AgentType = z
  .object({
    name: Name,
    variables: z.record(Name, z.number().finite()).default({}),
    states: z.array(Name).min(1),
    initial: Name,
    transitions: z.array(Transition).default([]),
  })
  .strict();
export type AgentType = z.infer<typeof AgentType>;

const Population = z
  .object({
    type: Name,
    count: z.number().int().min(0).max(100_000),
    /** Start in this state instead of the type's initial state. */
    state: Name.optional(),
    /** Starting values that differ from the type's. */
    variables: z.record(Name, z.number().finite()).default({}),
  })
  .strict();
export type Population = z.infer<typeof Population>;

const Graph = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("complete") }).strict(),
  /** Each agent linked to its `degree` nearest on a ring (degree even). */
  z.object({ kind: z.literal("ring"), degree: z.number().int().min(2) }).strict(),
  /** Erdős–Rényi: each pair linked with probability meanDegree/(n − 1). */
  z.object({ kind: z.literal("random"), meanDegree: z.number().positive() }).strict(),
  /** Watts–Strogatz: a ring whose links are rewired with probability `rewire`. */
  z
    .object({
      kind: z.literal("smallWorld"),
      degree: z.number().int().min(2),
      rewire: z.number().min(0).max(1),
    })
    .strict(),
  /** Barabási–Albert: each new agent links to `links` others, preferring the well linked. */
  z.object({ kind: z.literal("scaleFree"), links: z.number().int().min(1) }).strict(),
]);
export type Graph = z.infer<typeof Graph>;

const Environment = z.discriminatedUnion("kind", [
  /** Fully mixed: no neighbours; agents reach others with randomAgent and all. */
  z.object({ kind: z.literal("none") }).strict(),
  z
    .object({
      kind: z.literal("grid"),
      columns: z.number().int().min(1).max(2000),
      rows: z.number().int().min(1).max(2000),
      neighborhood: z.enum(["moore", "vonNeumann"]).default("moore"),
      wrap: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      kind: z.literal("continuous"),
      width: z.number().positive(),
      height: z.number().positive(),
      /** Agents closer than this are neighbours. */
      radius: z.number().positive(),
    })
    .strict(),
  z.object({ kind: z.literal("network"), graph: Graph }).strict(),
]);
export type Environment = z.infer<typeof Environment>;

export const AbmModel = z
  .object({
    name: z.string().min(1).default("model"),
    time: z
      .object({
        units: TimeUnitName.default("day"),
        stop: z.number().positive(),
        /** Record state counts every this many time units; must divide stop. */
        sampleEvery: z.number().positive().default(1),
      })
      .strict(),
    environment: Environment.default({ kind: "none" }),
    agentTypes: z.array(AgentType).min(1),
    populations: z.array(Population).min(1),
  })
  .strict();
export type AbmModel = z.infer<typeof AbmModel>;
export type AbmModelInput = z.input<typeof AbmModel>;

export const AbmIssue = z
  .object({
    code: z.enum([
      "duplicate_name",
      "unknown_type",
      "unknown_state",
      "unknown_variable",
      "environment",
      "condition_internal",
      "too_many_agents",
      "time",
      "process",
    ]),
    path: z.string(),
    message: z.string(),
  })
  .strict();
export type AbmIssue = z.infer<typeof AbmIssue>;
