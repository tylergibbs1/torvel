import { DetMath, type TrackLog, TrackRecorder } from "@torvel/contracts";
import { EventHeap, type HeapEvent, type Pcg32, roundHalfEven, substream } from "@torvel/engine";
import {
  type ContinuousComponent,
  type DiscreteCalendar,
  HybridPhase,
  runHybrid,
  TICKS_PER_UNIT,
} from "@torvel/stepper";
import { buildSpace, pick, type Space } from "./environment.ts";
import type { AbmModel, Action, Comparison, ReleaseAction, Transition } from "./schema.ts";

/**
 * Runs an agent-based model on the hybrid clock (docs/hybrid-time.md): statechart
 * timers in the agent-timer phase, messages in the message phase, then condition
 * transitions until none fires. Everything random comes from PCG32 substreams keyed
 * by the seed and the agent id, so a seed reproduces the run on every runtime.
 */

export class AbmLivelockError extends Error {
  override readonly name = "AbmLivelockError";
}

/** Condition rounds allowed in one instant before the run is declared a livelock. */
const MAX_ROUNDS = 1000;

interface TypeInfo {
  readonly name: string;
  readonly states: readonly string[];
  readonly variables: readonly string[];
  /** Transitions leaving each state (by state index), in declaration order. */
  readonly leaving: readonly (readonly CompiledTransition[])[];
  readonly hasConditions: boolean;
}

interface CompiledTransition {
  readonly index: number;
  readonly source: Transition;
  readonly to: number | null;
}

interface Agent {
  readonly id: string;
  readonly type: TypeInfo;
  readonly vars: Float64Array;
  readonly rng: Pcg32;
  state: number;
  /** Bumped on every state entry; timers from an earlier entry are stale. */
  epoch: number;
  enteredAt: number;
}

interface Ev extends HeapEvent {
  readonly agent: number;
  readonly epoch: number;
  /** Timer: the transition. Message: null. */
  readonly transition: CompiledTransition | null;
  readonly message: string | null;
}

/** `{ [agentType]: { [state]: value } }`. */
export type ByState<V> = Record<string, Record<string, V>>;

/** Internal keys are `type.state` (names cannot contain a dot). */
function nest<V>(entries: Iterable<readonly [string, V]>): ByState<V> {
  const out: ByState<V> = {};
  for (const [key, value] of entries) {
    const [type, state] = key.split(".") as [string, string];
    out[type] ??= {};
    out[type][state] = value;
  }
  return out;
}

export interface AbmAgentView {
  readonly id: string;
  readonly type: string;
  readonly state: string;
  readonly variables: Readonly<Record<string, number>>;
  readonly position: readonly [number, number] | null;
}

/**
 * Where every agent was at each sample time, for playback on a floor: positions in
 * environment units (grid cells are unit squares; agents in an environment without
 * positions stand in a square lattice by index), lanes indexing `states`.
 */
export interface AbmTrack {
  readonly log: TrackLog;
  /** `Type.State` for each lane. */
  readonly states: readonly string[];
  /** The space the positions lie in, from (0, 0). */
  readonly extent: { readonly width: number; readonly height: number };
}

/** Rows a track keeps; past this the log stops (`complete: false`). */
const TRACK_ROWS = 2_000_000;

export interface AbmResult {
  readonly seed: number;
  /** Sample times in model units, from 0 to stop. */
  readonly times: number[];
  /** Agents per type and state at each sample time (just before that instant's events). */
  readonly counts: ByState<number[]>;
  /** Agents per type and state at the horizon. */
  readonly final: ByState<number>;
  /** Agent-time spent per type and state, in model time units. */
  readonly timeInState: ByState<number>;
  readonly transitions: number;
  readonly messages: { sent: number; delivered: number; dropped: number };
  /** FNV-1a over every transition (time, agent, from, to): equal hashes, equal runs. */
  readonly hash: string;
  readonly agents?: AbmAgentView[];
  readonly track?: AbmTrack;
}

function compileTypes(model: AbmModel): Map<string, TypeInfo> {
  return new Map(
    model.agentTypes.map((t) => {
      const states = t.states;
      const compiled = t.transitions.map((source, index) => ({
        index,
        source,
        to: source.to === undefined ? null : states.indexOf(source.to),
      }));
      return [
        t.name,
        {
          name: t.name,
          states,
          variables: Object.keys(t.variables),
          leaving: states.map((_, s) => compiled.filter((c) => c.source.from === states[s])),
          hasConditions: t.transitions.some((tr) => tr.trigger.kind === "condition"),
        },
      ];
    }),
  );
}

/** FNV-1a 32-bit over small integers. */
function mix(h: number, x: number): number {
  let out = h;
  for (let k = 0; k < 4; k++) {
    out ^= (x >>> (k * 8)) & 0xff;
    out = Math.imul(out, 0x01000193) >>> 0;
  }
  return out;
}

export interface AbmRunOptions {
  readonly seed: number;
  /** Include every agent's final state, variables and position. */
  readonly agents?: boolean;
  /** Record every agent's position and state at each sample time. */
  readonly track?: boolean;
}

/** Hands an agent's `release` action to the process model of a hybrid run. */
export type ReleaseHook = (agent: number, action: ReleaseAction) => void;

/** An agent-based model as one part of a hybrid run (docs/hybrid-time.md). */
export interface AbmInstance {
  /** Agent timers, messages and the condition phase. */
  readonly calendar: DiscreteCalendar;
  /** Records state counts every `sampleEvery`. */
  readonly sampler: ContinuousComponent;
  /** The model's stop time in ticks. */
  readonly horizon: number;
  /** Queues `message` for agent number `agent` at tick `t` (the current instant). */
  send(agent: number, message: string, t: number): void;
  /** Closes the books at the horizon; call once, after the run. */
  finish(agents: boolean): AbmResult;
}

/** Runs a validated model once (call `validateAbm` first). */
export function simulateAbm(model: AbmModel, options: AbmRunOptions): AbmResult {
  const abm = startAbm(model, options.seed, null, options.track ?? false);
  runHybrid({ start: 0, until: abm.horizon, calendar: abm.calendar, components: [abm.sampler] });
  return abm.finish(options.agents ?? false);
}

/** Builds a validated model's agents at time 0, ready for `runHybrid`. */
export function startAbm(
  model: AbmModel,
  seed: number,
  release: ReleaseHook | null,
  track = false,
): AbmInstance {
  const tpu = TICKS_PER_UNIT[model.time.units];
  const horizon = model.time.stop * tpu;
  const types = compileTypes(model);

  const agents: Agent[] = [];
  for (const p of model.populations) {
    const type = types.get(p.type) as TypeInfo;
    const declared = model.agentTypes.find((t) => t.name === p.type);
    const values = { ...declared?.variables, ...p.variables };
    const initial = p.state ?? declared?.initial ?? "";
    for (let k = 0; k < p.count; k++) {
      const id = `${p.type}#${agents.length}`;
      agents.push({
        id,
        type,
        vars: Float64Array.from(type.variables, (v) => values[v] ?? 0),
        rng: substream(seed, id, "abm"),
        state: type.states.indexOf(initial),
        epoch: 0,
        enteredAt: 0,
      });
    }
  }
  const space: Space = buildSpace(
    model.environment,
    agents.length,
    substream(seed, "environment", "abm"),
  );
  const keyOf = (a: Agent, s = a.state) => `${a.type.name}.${a.type.states[s]}`;
  const keys = [...types.values()].flatMap((t) => t.states.map((s) => `${t.name}.${s}`));
  const stateTime = new Map(keys.map((k) => [k, 0]));

  const heap = new EventHeap<Ev>();
  let seq = 0;
  let now = 0;
  let hash = 0x811c9dc5;
  let transitions = 0;
  const messages = { sent: 0, delivered: 0, dropped: 0 };

  const holds = (a: number, c: Comparison): boolean => {
    const agent = agents[a] as Agent;
    const q = c.quantity;
    let v: number;
    if (q.kind === "variable") v = agent.vars[agent.type.variables.indexOf(q.name)] as number;
    else {
      const ns = space.neighbors(a);
      if (q.kind === "neighbors") {
        const n =
          q.state === undefined
            ? ns.length
            : ns.filter((o) => {
                const other = agents[o] as Agent;
                return other.type.states[other.state] === q.state;
              }).length;
        v = q.measure === "count" ? n : ns.length === 0 ? 0 : n / ns.length;
      } else {
        const slot = agent.type.variables.indexOf(q.variable);
        const mine = agent.vars[slot];
        const same = ns.filter((o) => {
          const other = agents[o] as Agent;
          return other.vars[other.type.variables.indexOf(q.variable)] === mine;
        }).length;
        v = ns.length === 0 ? 1 : same / ns.length;
      }
    }
    switch (c.op) {
      case "<":
        return v < c.value;
      case "<=":
        return v <= c.value;
      case ">":
        return v > c.value;
      case ">=":
        return v >= c.value;
      case "=":
        return v === c.value;
      case "!=":
        return v !== c.value;
    }
  };
  const all = (a: number, cs: readonly Comparison[] | undefined) =>
    (cs ?? []).every((c) => holds(a, c));

  const deliver = (to: number, message: string) => {
    messages.sent++;
    heap.push({
      time: now,
      phase: HybridPhase.AgentMessage,
      seq: seq++,
      cancelled: false,
      agent: to,
      epoch: 0,
      transition: null,
      message,
    });
  };

  const act = (a: number, action: Action) => {
    const agent = agents[a] as Agent;
    switch (action.kind) {
      case "set":
      case "add": {
        const slot = agent.type.variables.indexOf(action.variable);
        const old = agent.vars[slot] as number;
        agent.vars[slot] = action.kind === "set" ? action.value : old + action.value;
        return;
      }
      case "move":
        space.move(a, agent.rng);
        return;
      case "release":
        release?.(a, action);
        return;
      case "send": {
        const n = agents.length;
        switch (action.to) {
          case "self":
            deliver(a, action.message);
            return;
          case "neighbors":
            for (const o of space.neighbors(a)) deliver(o, action.message);
            return;
          case "randomNeighbor": {
            const ns = space.neighbors(a);
            if (ns.length > 0) deliver(ns[pick(agent.rng, ns.length)] as number, action.message);
            return;
          }
          case "randomAgent": {
            if (n < 2) return;
            const k = pick(agent.rng, n - 1);
            deliver(k >= a ? k + 1 : k, action.message);
            return;
          }
          case "all":
            for (let o = 0; o < n; o++) if (o !== a) deliver(o, action.message);
            return;
        }
      }
    }
  };

  const arm = (a: number, t: CompiledTransition) => {
    const agent = agents[a] as Agent;
    const trigger = t.source.trigger;
    let delay: number;
    if (trigger.kind === "timeout") delay = trigger.after;
    else if (trigger.kind === "rate") delay = -DetMath.log(agent.rng.nextOpen01()) / trigger.rate;
    else return;
    heap.push({
      time: now + roundHalfEven(delay * tpu),
      phase: HybridPhase.AgentTimer,
      seq: seq++,
      cancelled: false,
      agent: a,
      epoch: agent.epoch,
      transition: t,
      message: null,
    });
  };

  const enter = (a: number, state: number) => {
    const agent = agents[a] as Agent;
    agent.state = state;
    agent.epoch++;
    agent.enteredAt = now;
    for (const t of agent.type.leaving[state] ?? []) arm(a, t);
  };

  const fire = (a: number, t: CompiledTransition) => {
    const agent = agents[a] as Agent;
    for (const action of t.source.actions) act(a, action);
    transitions++;
    hash = mix(
      mix(mix(mix(mix(hash, now), Math.floor(now / 4294967296)), a), agent.state),
      t.to ?? -1,
    );
    if (t.to === null) {
      arm(a, t);
      return;
    }
    const key = keyOf(agent);
    stateTime.set(key, (stateTime.get(key) as number) + (now - agent.enteredAt));
    enter(a, t.to);
  };

  const conditionPass = (): boolean => {
    let fired = false;
    agents.forEach((agent, a) => {
      if (!agent.type.hasConditions) return;
      for (const t of agent.type.leaving[agent.state] ?? []) {
        if (t.source.trigger.kind === "condition" && all(a, t.source.trigger.when)) {
          fire(a, t);
          fired = true;
          return;
        }
      }
    });
    return fired;
  };

  const calendar: DiscreteCalendar = {
    nextTime: () => heap.peek()?.time,
    runInstant(t) {
      now = t;
      for (let round = 0; ; round++) {
        for (let e = heap.peek(); e !== undefined && e.time === t; e = heap.peek()) {
          heap.pop();
          const agent = agents[e.agent] as Agent;
          if (e.transition !== null) {
            if (e.epoch !== agent.epoch) continue;
            const trigger = e.transition.source.trigger;
            if (trigger.kind !== "condition" && !all(e.agent, trigger.guard)) continue;
            fire(e.agent, e.transition);
            continue;
          }
          const match = (agent.type.leaving[agent.state] ?? []).find(
            (tr) =>
              tr.source.trigger.kind === "message" &&
              tr.source.trigger.message === e.message &&
              all(e.agent, tr.source.trigger.guard),
          );
          if (match === undefined) messages.dropped++;
          else {
            messages.delivered++;
            fire(e.agent, match);
          }
        }
        if (!conditionPass()) return;
        if (round >= MAX_ROUNDS) {
          throw new AbmLivelockError(
            `condition transitions kept firing at time ${t / tpu} (${MAX_ROUNDS} rounds); a condition and its target state undo each other`,
          );
        }
      }
    },
  };

  const step = model.time.sampleEvery * tpu;
  const times: number[] = [];
  const counts = new Map(keys.map((k) => [k, [] as number[]]));
  const lattice = Math.max(1, Math.ceil(Math.sqrt(agents.length)));
  const extent = trackExtent(model.environment, lattice, agents.length);
  const lanes = new Map(keys.map((k, i) => [k, i]));
  const recorder = track ? new TrackRecorder(step, step, TRACK_ROWS) : null;
  const frame = (t: number) => {
    if (recorder === null || !recorder.beginFrame(t)) return;
    agents.forEach((agent, a) => {
      const at = space.position(a);
      const [x, y] =
        at === null
          ? [(a % lattice) + 0.5, Math.floor(a / lattice) + 0.5]
          : model.environment.kind === "grid"
            ? [at[0] + 0.5, at[1] + 0.5]
            : at;
      recorder.row(a, x, y, lanes.get(keyOf(agent)) as number);
    });
    recorder.endFrame();
  };
  const sample = (t: number) => {
    frame(t);
    times.push(t / tpu);
    const tally = new Map(keys.map((k) => [k, 0]));
    for (const agent of agents) tally.set(keyOf(agent), (tally.get(keyOf(agent)) as number) + 1);
    for (const [k, v] of tally) counts.get(k)?.push(v);
  };
  // Sampling is a fixed-step part: it records the left limit at each boundary.
  const sampler: ContinuousComponent = {
    id: "sampler",
    stepTicks: step,
    prepare: (to) => {
      now = to;
    },
    commit: () => sample(now),
  };

  agents.forEach((_, a) => {
    enter(a, (agents[a] as Agent).state);
  });
  sample(0);

  const finish = (withAgents: boolean): AbmResult => {
    now = horizon;
    for (const agent of agents) {
      const key = keyOf(agent);
      stateTime.set(key, (stateTime.get(key) as number) + (now - agent.enteredAt));
    }
    const final = nest(keys.map((k) => [k, counts.get(k)?.at(-1) ?? 0] as const));
    const result: AbmResult = {
      seed,
      times,
      counts: nest(counts),
      final,
      timeInState: nest([...stateTime].map(([k, v]) => [k, v / tpu] as const)),
      transitions,
      messages,
      hash: hash.toString(16).padStart(8, "0"),
    };
    const tracked =
      recorder === null
        ? result
        : { ...result, track: { log: recorder.read(), states: keys, extent } };
    if (!withAgents) return tracked;
    return {
      ...tracked,
      agents: agents.map((agent, a) => ({
        id: agent.id,
        type: agent.type.name,
        state: agent.type.states[agent.state] as string,
        variables: Object.fromEntries(
          agent.type.variables.map((v, i) => [v, agent.vars[i] as number]),
        ),
        position: space.position(a),
      })),
    };
  };
  return {
    calendar,
    sampler,
    horizon,
    send(agent, message, t) {
      now = t;
      deliver(agent, message);
    },
    finish,
  };
}

function trackExtent(
  e: AbmModel["environment"],
  lattice: number,
  agents: number,
): { width: number; height: number } {
  switch (e.kind) {
    case "grid":
      return { width: e.columns, height: e.rows };
    case "continuous":
      return { width: e.width, height: e.height };
    default:
      return { width: lattice, height: Math.max(1, Math.ceil(agents / lattice)) };
  }
}
