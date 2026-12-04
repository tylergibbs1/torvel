import type { AbmModel, DynamicsDocument, SdModel } from "../../data/dynamics.ts";

/**
 * The stock-and-flow and statechart diagrams as plain node and edge lists, built from the
 * dynamics document alone. The canvases only draw these; nothing here touches React Flow.
 */

export type SdKind = "stock" | "flow" | "aux" | "parameter";
type Point = { readonly x: number; readonly y: number };

export interface SdNode {
  readonly id: string;
  readonly name: string;
  readonly kind: SdKind;
  readonly position: Point;
  /** The equation, initial value or parameter value as the node shows it. */
  readonly expression: string;
  readonly units: string | undefined;
  /** An auxiliary that reads its value through a lookup table. */
  readonly lookup: boolean;
}

export interface SdEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  /** pipe: material moving through a flow; link: an equation reading another variable. */
  readonly kind: "pipe" | "link";
}

export const sdNodeId = (name: string) => `sd:${name}`;
export const stateNodeId = (type: string, state: string) => `st:${type}.${state}`;
export const stateKey = (type: string, state: string) => `${type}.${state}`;
export const transitionId = (type: string, index: number) => `tr:${type}:${index}`;

/** Names compare as the SD engine compares them: case and `_`/space blind. */
export const sameName = (a: string, b: string) => canon(a) === canon(b);
const canon = (s: string) => s.toLowerCase().replace(/[ _]+/g, "_");

/** The variable names an equation reads (identifiers that name a variable of the model). */
export function references(equation: string | number, names: readonly string[]): string[] {
  if (typeof equation === "number") return [];
  const words = new Set((equation.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? []).map(canon));
  return names.filter((n) => words.has(canon(n)));
}

/** Where an unplaced node goes: its kind's row, in the order the model lists it. */
function placed(
  positions: Readonly<Record<string, Point>>,
  key: string,
  row: number,
  index: number,
): Point {
  return positions[key] ?? { x: 40 + index * 180, y: 40 + row * 140 };
}

const ROW: Readonly<Record<SdKind, number>> = { parameter: 0, aux: 1, flow: 2, stock: 3 };

export function stockFlowGraph(
  sd: SdModel,
  diagram: DynamicsDocument["diagram"],
): { nodes: SdNode[]; edges: SdEdge[] } {
  const at = (name: string, kind: SdKind, i: number) =>
    placed(diagram.stockFlow, name, ROW[kind], i);
  const nodes: SdNode[] = [
    ...sd.stocks.map((v, i) => ({
      id: sdNodeId(v.name),
      name: v.name,
      kind: "stock" as const,
      position: at(v.name, "stock", i),
      expression: String(v.initial),
      units: v.units,
      lookup: false,
    })),
    ...sd.flows.map((v, i) => ({
      id: sdNodeId(v.name),
      name: v.name,
      kind: "flow" as const,
      position: at(v.name, "flow", i),
      expression: String(v.equation),
      units: v.units,
      lookup: false,
    })),
    ...sd.auxes.map((v, i) => ({
      id: sdNodeId(v.name),
      name: v.name,
      kind: "aux" as const,
      position: at(v.name, "aux", i),
      expression: String(v.equation),
      units: v.units,
      lookup: v.lookup !== undefined,
    })),
    ...sd.parameters.map((v, i) => ({
      id: sdNodeId(v.name),
      name: v.name,
      kind: "parameter" as const,
      position: at(v.name, "parameter", i),
      expression: String(v.value),
      units: v.units,
      lookup: false,
    })),
  ];
  const names = nodes.map((n) => n.name);
  const edges: SdEdge[] = [];
  for (const stock of sd.stocks) {
    for (const flow of stock.outflows) {
      edges.push({
        id: `pipe:${stock.name}>${flow}`,
        source: sdNodeId(stock.name),
        target: sdNodeId(flow),
        kind: "pipe",
      });
    }
    for (const flow of stock.inflows) {
      edges.push({
        id: `pipe:${flow}>${stock.name}`,
        source: sdNodeId(flow),
        target: sdNodeId(stock.name),
        kind: "pipe",
      });
    }
  }
  const readers: readonly { name: string; equation: string | number }[] = [
    ...sd.stocks.map((s) => ({ name: s.name, equation: s.initial })),
    ...sd.flows,
    ...sd.auxes,
  ];
  for (const reader of readers) {
    for (const from of references(reader.equation, names)) {
      if (sameName(from, reader.name)) continue;
      edges.push({
        id: `link:${from}>${reader.name}`,
        source: sdNodeId(from),
        target: sdNodeId(reader.name),
        kind: "link",
      });
    }
  }
  return { nodes, edges };
}

type AgentType = AbmModel["agentTypes"][number];
export type Trigger = AgentType["transitions"][number]["trigger"];

export interface StateNode {
  readonly id: string;
  readonly type: string;
  readonly state: string;
  readonly position: Point;
  readonly initial: boolean;
  /** Transitions that stay in the state (actions only), drawn as a count on the state. */
  readonly internal: number;
}

export interface TransitionEdge {
  readonly id: string;
  readonly index: number;
  readonly source: string;
  readonly target: string;
  readonly trigger: Trigger;
}

export function statechartGraph(
  agentType: AgentType,
  diagram: DynamicsDocument["diagram"],
): { nodes: StateNode[]; edges: TransitionEdge[] } {
  const type = agentType.name;
  const nodes = agentType.states.map((state, i) => ({
    id: stateNodeId(type, state),
    type,
    state,
    position: diagram.statechart[stateKey(type, state)] ?? { x: 40 + i * 220, y: 120 },
    initial: state === agentType.initial,
    internal: agentType.transitions.filter((t) => t.from === state && t.to === undefined).length,
  }));
  const edges = agentType.transitions.flatMap((t, index) =>
    t.to === undefined
      ? []
      : [
          {
            id: transitionId(type, index),
            index,
            source: stateNodeId(type, t.from),
            target: stateNodeId(type, t.to),
            trigger: t.trigger,
          },
        ],
  );
  return { nodes, edges };
}
