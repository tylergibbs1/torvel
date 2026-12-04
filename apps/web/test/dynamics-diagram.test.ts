import { loadModelSample, loadSample } from "@torvel/fixtures";
import { applyDynamics, type DynamicsDocument, DynamicsOp } from "@torvel/hybrid";
import { describe, expect, it } from "vitest";
import type { DynamicsOpInput, SdModel } from "../src/data/dynamics.ts";
import { sdNodeId, statechartGraph, stockFlowGraph } from "../src/workspace/dynamics/graph.ts";
import {
  addSdVariable,
  addState,
  addTransition,
  connectPipe,
  newAbmModel,
  newSdModel,
  populationLabel,
  removeState,
  renameSdVariable,
  setFlowEnds,
  setPopulation,
  updateVariable,
} from "../src/workspace/dynamics/ops.ts";

/** What the server would hold after the ops: the same parse and apply as dynamics.apply. */
const run = (doc: DynamicsDocument, ops: readonly DynamicsOpInput[]) =>
  applyDynamics(
    doc,
    ops.map((op) => DynamicsOp.parse(op)),
  );

const demand = () => loadSample("demand-line").dynamics;
const sdOf = (doc: DynamicsDocument): SdModel => {
  if (doc.model.sd === undefined) throw new Error("no SD model");
  return doc.model.sd;
};

describe("stock-and-flow diagram", () => {
  it("draws pipes from stock lists and links from what equations read", () => {
    const doc = demand();
    const { nodes, edges } = stockFlowGraph(sdOf(doc), doc.diagram);
    expect(nodes.map((n) => n.name).sort()).toEqual(
      ["Placed", "backlog", "base_demand", "ordering", "sensitivity"].sort(),
    );
    expect(edges.filter((e) => e.kind === "pipe").map((e) => e.id)).toEqual([
      "pipe:ordering>Placed",
    ]);
    expect(
      edges
        .filter((e) => e.kind === "link")
        .map((e) => e.source)
        .sort(),
    ).toEqual([sdNodeId("backlog"), sdNodeId("base_demand"), sdNodeId("sensitivity")].sort());
    // Stored positions win; nothing is placed twice.
    expect(nodes.find((n) => n.name === "Placed")?.position).toEqual(doc.diagram.stockFlow.Placed);
  });

  it("builds a model gesture by gesture that the server accepts and runs as drawn", () => {
    let doc: DynamicsDocument = { ...demand(), model: { couplings: [] } };
    doc = run(doc, [{ op: "set_sd", model: newSdModel(48) }]);
    const stock = addSdVariable(sdOf(doc), "stock", { x: 300, y: 200 });
    doc = run(doc, stock.ops);
    const flow = addSdVariable(sdOf(doc), "flow", { x: 100, y: 200 });
    doc = run(doc, flow.ops);
    doc = run(doc, connectPipe(sdOf(doc), flow.name, stock.name) ?? []);
    doc = run(doc, updateVariable(sdOf(doc), flow.name, { equation: 5, units: "orders/hour" }));
    expect(sdOf(doc).stocks[0]).toMatchObject({ name: "Stock1", inflows: ["Flow1"] });
    expect(doc.diagram.stockFlow.Stock1).toEqual({ x: 300, y: 200 });
    // Connecting the same pair again changes nothing.
    expect(connectPipe(sdOf(doc), flow.name, stock.name)).toBeNull();

    doc = run(doc, setFlowEnds(sdOf(doc), flow.name, { from: stock.name, to: null }));
    expect(sdOf(doc).stocks[0]).toMatchObject({ inflows: [], outflows: ["Flow1"] });
  });

  it("renames a variable everywhere it is used, keeping its place", () => {
    const doc = demand();
    const next = run(doc, renameSdVariable(doc, "backlog", "queue_length"));
    const sd = sdOf(next);
    expect(sd.parameters.some((p) => p.name === "queue_length")).toBe(true);
    expect(String(sd.flows.find((f) => f.name === "ordering")?.equation)).toContain("queue_length");
    expect(String(sd.flows.find((f) => f.name === "ordering")?.equation)).not.toMatch(
      /\bbacklog\b/,
    );
    expect(next.diagram.stockFlow.queue_length).toEqual(doc.diagram.stockFlow.backlog);
  });
});

describe("statechart diagram", () => {
  it("adds states and transitions, and keeps the initial state", () => {
    let doc: DynamicsDocument = { ...demand(), model: { couplings: [] } };
    doc = run(doc, [{ op: "set_abm", model: newAbmModel(48) }]);
    const type = () => {
      const a = doc.model.abm?.agentTypes[0];
      if (a === undefined) throw new Error("no agent type");
      return a;
    };
    const added = addState(type(), { x: 500, y: 120 });
    doc = run(doc, added.ops);
    doc = run(doc, addTransition(type(), "Busy", added.state));
    const graph = statechartGraph(type(), doc.diagram);
    expect(graph.nodes.map((n) => [n.state, n.initial])).toEqual([
      ["Idle", true],
      ["Busy", false],
      ["State1", false],
    ]);
    expect(graph.nodes[2]?.position).toEqual({ x: 500, y: 120 });
    expect(graph.edges).toHaveLength(3);
    expect(removeState(type(), "Idle")).toBeNull();
    doc = run(doc, removeState(type(), added.state) ?? []);
    expect(type().transitions).toHaveLength(2);
  });
});

describe("populations", () => {
  // The segregation sample places 405 residents of each group: two populations of one type.
  const segregation = () => {
    const sample = loadModelSample("segregation");
    if (sample.kind !== "agentBased") throw new Error("not agent-based");
    return sample.model;
  };

  it("changes only the population edited when two share an agent type", () => {
    const abm = segregation();
    const [op] = setPopulation(abm, 1, 300);
    expect(op).toMatchObject({ op: "abm", edit: { op: "set_populations" } });
    const populations =
      op?.op === "abm" && op.edit.op === "set_populations" ? op.edit.populations : [];
    expect(populations.map((p) => p.count)).toEqual([405, 300]);
  });

  it("labels populations of one type by their starting values", () => {
    const abm = segregation();
    expect(abm.populations.map((p) => populationLabel(abm, p))).toEqual([
      "resident (group 0)",
      "resident (group 1)",
    ]);
  });
});
