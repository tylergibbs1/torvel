import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, policy } from "@torvel/commands";
import { describe, expect, it } from "vitest";
import { createMcpServer, localBackend } from "../src/index.ts";

// Rail through MCP: lay a yard, a train and a Rail Transport with model_apply alone (no new
// tool), read the validation an unfinished yard gets, run it and read the train's metrics.

// biome-ignore lint/suspicious/noExplicitAny: tool results are JSON the assertions inspect.
type Json = any;

async function setup() {
  const session = createSession({ agentPolicy: policy(["write", "run"], []) });
  await session.dispatch("project.new", { name: "Rail" }, { kind: "gui" });
  const server = await createMcpServer({ backend: localBackend(session) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "rail", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Json> => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text?: string }[])[0]?.text ?? "null";
    if (r.isError && name !== "model_apply") throw new Error(`${name}: ${text}`);
    return r.structuredContent ?? JSON.parse(text);
  };
  const revision = async () => (await call("project_info")).revision;
  return { call, revision };
}

/** A 1 km line: load on the first 200 m, a 600 m main line, unload on the last 200 m. */
const YARD = {
  kind: "railYard",
  id: "yard",
  name: "Yard",
  nodes: [
    { id: "dock", x: 0, y: 0 },
    { id: "a", x: 200, y: 0 },
    { id: "b", x: 800, y: 0 },
    { id: "far", x: 1000, y: 0 },
  ],
  tracks: [
    { id: "load", from: "dock", to: "a" },
    { id: "main", from: "a", to: "b" },
    { id: "unload", from: "b", to: "far" },
  ],
};

const TRAIN = {
  kind: "train",
  id: "shuttle",
  name: "Shuttle",
  yard: "yard",
  locomotive: {
    speed: { value: 10, unit: "m/s" },
    acceleration: { value: 0.5, unit: "m/s2" },
    deceleration: { value: 1, unit: "m/s2" },
  },
  cars: [{ count: 2, capacity: 5 }],
  start: { track: "load", facing: "a" },
  itinerary: [
    { kind: "load", transport: "carry", until: "available" },
    { kind: "unload", transport: "carry" },
  ],
  repeat: true,
};

describe("rail through MCP", () => {
  it("lays, validates and runs a rail line with model_apply alone", async () => {
    const { call, revision } = await setup();

    // A third track at node `a` without a switch: the yard is unfinished and validation says so.
    const spur = { id: "spur", from: "a", to: "dock" };
    const bad = await call("model_apply", {
      expectedRevision: await revision(),
      ops: [{ op: "add_object", object: { ...YARD, tracks: [...YARD.tracks, spur] } }],
    });
    expect(bad.newIssues.map((i: Json) => i.code)).toContain("invalid_rail");
    expect(JSON.stringify(bad.newIssues)).toMatch(/switch/);

    const done = await call("model_apply", {
      expectedRevision: await revision(),
      ops: [
        { op: "remove_object", id: "yard" },
        { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
        { op: "add_object", object: YARD },
        {
          op: "add_object",
          object: {
            kind: "source",
            id: "src",
            name: "Parts",
            entityType: "part",
            interarrival: { kind: "constant", value: 60, unit: "s" },
          },
        },
        {
          op: "add_object",
          object: {
            kind: "railTransport",
            id: "carry",
            name: "Carry",
            yard: "yard",
            loadTrack: "load",
            unloadTrack: "unload",
          },
        },
        { op: "add_object", object: TRAIN },
        { op: "add_object", object: { kind: "sink", id: "out", name: "Warehouse" } },
        { op: "connect", from: "src", to: "carry" },
        { op: "connect", from: "carry", to: "out" },
      ],
    });
    expect(done.newIssues).toEqual([]);
    // The approval diff names what changed in words.
    expect(JSON.stringify(done.diff)).toMatch(/Shuttle/);
    expect((await call("model_validate")).ok).toBe(true);

    const run = await call("simulation_start", {
      horizon: { value: 1, unit: "h" },
      replications: 1,
      wait: true,
    });
    const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
    expect(r.system.completions.mean).toBeGreaterThan(40);
    expect(JSON.stringify(r)).toMatch(/shuttle/);
  });
});
