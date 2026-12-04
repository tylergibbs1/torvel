import type {
  AbmModel,
  AgentType,
  DynamicsDocument,
  DynamicsOpInput,
  SdModel,
} from "../../data/dynamics.ts";
import { t } from "../../locales/t.ts";
import { references, type SdKind, sameName, stateKey, type Trigger } from "./graph.ts";

/**
 * The dynamics.apply ops behind each canvas gesture, as pure functions of the document. One
 * gesture is one batch, so it is one undo step on the server.
 */

type Point = { readonly x: number; readonly y: number };
type Ops = DynamicsOpInput[];

const BASE: Readonly<Record<SdKind, string>> = {
  stock: "Stock",
  flow: "Flow",
  aux: "Variable",
  parameter: "Parameter",
};

/** Below `at` until no node sits within a node's height of it, so a new node never hides another. */
export function clearSpot(at: Point, taken: readonly Point[]): Point {
  const step = 96;
  let y = at.y;
  while (taken.some((p) => Math.abs(p.x - at.x) < 160 && Math.abs(p.y - y) < step)) y += step;
  return { x: at.x, y };
}

/** `Stock1`, `Stock2`, …: the first free name for a new variable or state. */
export function freeName(base: string, taken: readonly string[]): string {
  for (let i = 1; ; i++) {
    const name = `${base}${i}`;
    if (!taken.some((n) => sameName(n, name))) return name;
  }
}

const sdNames = (sd: SdModel): string[] => [
  ...sd.stocks.map((v) => v.name),
  ...sd.flows.map((v) => v.name),
  ...sd.auxes.map((v) => v.name),
  ...sd.parameters.map((v) => v.name),
];

/** A whole SD model to start from: one time axis that matches the run horizon. */
export function newSdModel(horizonHours: number): SdModel {
  return {
    name: "model",
    time: { start: 0, stop: horizonHours, dt: 0.25, units: "hour" },
    method: "euler",
    stocks: [],
    flows: [],
    auxes: [],
    parameters: [],
    lookups: [],
  };
}

/** A whole agent model to start from: one type with two states, 100 agents. */
export function newAbmModel(horizonHours: number): AbmModel {
  return {
    name: "model",
    time: {
      units: "hour",
      stop: horizonHours,
      sampleEvery: Number.isInteger(horizonHours) ? 1 : horizonHours,
    },
    environment: { kind: "none" },
    agentTypes: [
      {
        name: "Agent",
        variables: {},
        states: ["Idle", "Busy"],
        initial: "Idle",
        transitions: [
          { from: "Idle", to: "Busy", trigger: { kind: "rate", rate: 1 }, actions: [] },
          { from: "Busy", to: "Idle", trigger: { kind: "timeout", after: 1 }, actions: [] },
        ],
      },
    ],
    populations: [{ type: "Agent", count: 100, variables: {} }],
  };
}

export function addSdVariable(sd: SdModel, kind: SdKind, at: Point): { name: string; ops: Ops } {
  const name = freeName(BASE[kind], sdNames(sd));
  const variable =
    kind === "stock"
      ? { kind, variable: { name, initial: 0, inflows: [], outflows: [] } }
      : kind === "parameter"
        ? { kind, variable: { name, value: 1 } }
        : { kind, variable: { name, equation: 0 } };
  return {
    name,
    ops: [
      { op: "sd", edit: { op: "put_sd_variable", ...variable } },
      { op: "move_node", diagram: "stockFlow", key: name, x: at.x, y: at.y },
    ],
  };
}

/** Connects a stock and a flow: stock → flow drains the stock, flow → stock fills it. */
export function connectPipe(sd: SdModel, from: string, to: string): Ops | null {
  const stock = (n: string) => sd.stocks.find((s) => sameName(s.name, n));
  const flow = (n: string) => sd.flows.find((f) => sameName(f.name, n));
  const drain = stock(from);
  const fill = stock(to);
  if (drain && flow(to) && !drain.outflows.some((f) => sameName(f, to))) {
    return [stockOp({ ...drain, outflows: [...drain.outflows, to] })];
  }
  if (fill && flow(from) && !fill.inflows.some((f) => sameName(f, from))) {
    return [stockOp({ ...fill, inflows: [...fill.inflows, from] })];
  }
  return null;
}

const stockOp = (stock: SdModel["stocks"][number]): DynamicsOpInput => ({
  op: "sd",
  edit: { op: "put_sd_variable", kind: "stock", variable: stock },
});

/** Sets which stock a flow drains and which it fills (null: from or to outside the model). */
export function setFlowEnds(
  sd: SdModel,
  flow: string,
  ends: { readonly from: string | null; readonly to: string | null },
): Ops {
  return sd.stocks.flatMap((s) => {
    const outflows = s.outflows.filter((f) => !sameName(f, flow));
    const inflows = s.inflows.filter((f) => !sameName(f, flow));
    if (ends.from !== null && sameName(s.name, ends.from)) outflows.push(flow);
    if (ends.to !== null && sameName(s.name, ends.to)) inflows.push(flow);
    const same = outflows.length === s.outflows.length && inflows.length === s.inflows.length;
    return same && outflows.every((f, i) => f === s.outflows[i])
      ? []
      : [stockOp({ ...s, inflows, outflows })];
  });
}

/** Renames a variable everywhere: its definition, stocks' flow lists, equations and its place. */
export function renameSdVariable(doc: DynamicsDocument, from: string, to: string): Ops {
  const sd = doc.model.sd;
  if (sd === undefined || sameName(from, to)) return [];
  const word = new RegExp(`(?<![A-Za-z0-9_])${from.replace(/_/g, "[ _]")}(?![A-Za-z0-9_])`, "gi");
  const eq = (e: string | number) =>
    typeof e === "number" || references(e, [from]).length === 0 ? e : e.replace(word, to);
  const name = <T extends { name: string }>(v: T): T =>
    sameName(v.name, from) ? { ...v, name: to } : v;
  const list = (names: readonly string[]) => names.map((n) => (sameName(n, from) ? to : n));
  const next: SdModel = {
    ...sd,
    stocks: sd.stocks.map((s) => ({
      ...name(s),
      initial: eq(s.initial),
      inflows: list(s.inflows),
      outflows: list(s.outflows),
    })),
    flows: sd.flows.map((f) => ({ ...name(f), equation: eq(f.equation) })),
    auxes: sd.auxes.map((a) => ({ ...name(a), equation: eq(a.equation) })),
    parameters: sd.parameters.map(name),
  };
  const at = Object.entries(doc.diagram.stockFlow).find(([k]) => sameName(k, from))?.[1];
  return [
    { op: "set_sd", model: next },
    ...(at === undefined
      ? []
      : [{ op: "move_node" as const, diagram: "stockFlow" as const, key: to, ...at }]),
  ];
}

const typeOp = (agentType: AgentType): DynamicsOpInput => ({
  op: "abm",
  edit: { op: "put_agent_type", agentType },
});

export function addState(agentType: AgentType, at: Point): { state: string; ops: Ops } {
  const state = freeName("State", agentType.states);
  return {
    state,
    ops: [
      typeOp({ ...agentType, states: [...agentType.states, state] }),
      {
        op: "move_node",
        diagram: "statechart",
        key: stateKey(agentType.name, state),
        x: at.x,
        y: at.y,
      },
    ],
  };
}

/** A new transition between two states fires after one time unit until the user says otherwise. */
export function addTransition(agentType: AgentType, from: string, to: string): Ops {
  return [
    typeOp({
      ...agentType,
      transitions: [
        ...agentType.transitions,
        { from, to, trigger: { kind: "timeout", after: 1 }, actions: [] },
      ],
    }),
  ];
}

export function setTrigger(agentType: AgentType, index: number, trigger: Trigger): Ops {
  return [
    typeOp({
      ...agentType,
      transitions: agentType.transitions.map((t, i) => (i === index ? { ...t, trigger } : t)),
    }),
  ];
}

export function removeTransition(agentType: AgentType, index: number): Ops {
  return [
    typeOp({ ...agentType, transitions: agentType.transitions.filter((_, i) => i !== index) }),
  ];
}

/**
 * Removes a state with the transitions into and out of it. The initial state stays: a type
 * always starts somewhere, so it is null for that one.
 */
export function removeState(agentType: AgentType, state: string): Ops | null {
  if (state === agentType.initial) return null;
  return [
    typeOp({
      ...agentType,
      states: agentType.states.filter((s) => s !== state),
      transitions: agentType.transitions.filter((t) => t.from !== state && t.to !== state),
    }),
  ];
}

/** The trigger a kind starts with when the user switches to it. */
export function defaultTrigger(kind: Trigger["kind"], agentType: AgentType): Trigger {
  switch (kind) {
    case "timeout":
      return { kind, after: 1 };
    case "rate":
      return { kind, rate: 1 };
    case "message":
      return { kind, message: "go" };
    case "condition": {
      const variable = Object.keys(agentType.variables)[0];
      const quantity =
        variable === undefined
          ? ({ kind: "neighbors", measure: "count" } as const)
          : ({ kind: "variable", name: variable } as const);
      return { kind, when: [{ quantity, op: ">", value: 0 }] };
    }
  }
}

/** What the variable form edits; each field applies only to the kinds that have it. */
export interface VariablePatch {
  readonly initial?: string | number;
  readonly equation?: string | number;
  readonly value?: number;
  readonly units?: string;
}

/** The op that writes a patch into the variable called `name`, whatever its kind. */
export function updateVariable(sd: SdModel, name: string, patch: VariablePatch): Ops {
  const units = patch.units === undefined ? {} : { units: patch.units };
  const find = <T extends { name: string }>(list: readonly T[]) =>
    list.find((v) => sameName(v.name, name));
  const stock = find(sd.stocks);
  if (stock) return [stockOp({ ...stock, ...units, initial: patch.initial ?? stock.initial })];
  const flow = find(sd.flows);
  if (flow) {
    const variable = { ...flow, ...units, equation: patch.equation ?? flow.equation };
    return [{ op: "sd", edit: { op: "put_sd_variable", kind: "flow", variable } }];
  }
  const aux = find(sd.auxes);
  if (aux) {
    const variable = { ...aux, ...units, equation: patch.equation ?? aux.equation };
    return [{ op: "sd", edit: { op: "put_sd_variable", kind: "aux", variable } }];
  }
  const parameter = find(sd.parameters);
  if (parameter) {
    const variable = { ...parameter, ...units, value: patch.value ?? parameter.value };
    return [{ op: "sd", edit: { op: "put_sd_variable", kind: "parameter", variable } }];
  }
  return [];
}

/**
 * Sets how many agents population `index` places. By position: several populations may share an
 * agent type (the segregation sample places one per group).
 */
export function setPopulation(abm: AbmModel, index: number, count: number): Ops {
  return [
    {
      op: "abm",
      edit: {
        op: "set_populations",
        populations: abm.populations.map((p, i) => (i === index ? { ...p, count } : p)),
      },
    },
  ];
}

type Population = AbmModel["populations"][number];

/**
 * A population's name: its agent type, plus its starting state and values when another
 * population has the same type.
 */
export function populationLabel(abm: AbmModel, population: Population): string {
  const shared = abm.populations.filter((p) => p.type === population.type).length > 1;
  if (!shared) return population.type;
  const starts = [
    ...(population.state === undefined ? [] : [population.state]),
    ...Object.entries(population.variables).map(([name, value]) => `${name} ${value}`),
  ];
  const detail =
    starts.length > 0 ? starts.join(", ") : String(abm.populations.indexOf(population) + 1);
  return t("dynamics.populationOf", { type: population.type, detail });
}
