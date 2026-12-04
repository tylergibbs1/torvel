import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, policy } from "@torvel/commands";
import { describe, expect, it } from "vitest";
import { createMcpServer, localBackend } from "../src/index.ts";

// Storage and lifting through MCP: a rack and a crane built with model_apply alone, validation
// naming what a crane needs, and a run whose results match the hand-worked fixtures
// (packages/fixtures/src/reference/storage.ts).

// biome-ignore lint/suspicious/noExplicitAny: tool results are JSON the assertions inspect.
type Json = any;

async function setup() {
  const session = createSession({ agentPolicy: policy(["write", "run"], []) });
  await session.dispatch("project.new", { name: "Storage" }, { kind: "gui" });
  const server = await createMcpServer({ backend: localBackend(session), toolset: "all" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "storage", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Json> => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text?: string }[])[0]?.text ?? "null";
    if (r.isError) throw new Error(`${name}: ${text}`);
    return r.structuredContent ?? JSON.parse(text);
  };
  const apply = async (ops: unknown[]) =>
    call("model_apply", { expectedRevision: (await call("project_info")).revision, ops });
  await apply([{ op: "add_entity_type", entityType: { id: "part", name: "Part" } }]);
  return { call, apply };
}

const m = (value: number) => ({ value, unit: "m" });
const mps = (value: number) => ({ value, unit: "m/s" });
const every = (s: number) => ({ kind: "constant", value: s, unit: "s" });
const box = (x: number, y: number) => ({
  x,
  y,
  rotation: 0,
  size: { width: 2, depth: 2, height: 1 },
});

describe("storage through MCP", () => {
  it("builds a rack by its label and runs it as the fixture says", async () => {
    const { call, apply } = await setup();
    await apply([
      {
        op: "add_object",
        object: {
          kind: "source",
          id: "src",
          name: "Loads",
          entityType: "part",
          interarrival: every(1),
          maxArrivals: 4,
        },
      },
      {
        op: "add_object",
        object: {
          kind: "Rack",
          id: "rack",
          name: "Rack",
          structure: {
            kind: "rack",
            aisles: 1,
            bays: 2,
            levels: 2,
            bayWidth: m(2),
            levelHeight: m(2),
            aisleWidth: m(3),
            faceDepth: m(1),
          },
          handling: { horizontal: mps(1), vertical: mps(1), handleTime: { value: 1, unit: "s" } },
          dwell: every(100),
        },
      },
      { op: "add_object", object: { kind: "sink", id: "exit", name: "Exit" } },
      { op: "connect", from: "src", to: "rack" },
      { op: "connect", from: "rack", to: "exit" },
    ]);
    expect((await call("model_validate")).ok).toBe(true);
    const run = await call("simulation_start", {
      horizon: { value: 200, unit: "s" },
      replications: 1,
      wait: true,
    });
    const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
    expect(r.system.completions.mean).toBe(4);
  });

  it("says a crane needs its ends placed, then carries once they are", async () => {
    const { call, apply } = await setup();
    await apply([
      {
        op: "add_object",
        object: {
          kind: "source",
          id: "src",
          name: "Pickup",
          entityType: "part",
          interarrival: every(10),
          maxArrivals: 2,
        },
      },
      {
        op: "add_object",
        object: {
          kind: "Crane",
          id: "crane",
          name: "Crane",
          bridge: mps(1),
          trolley: mps(0.5),
          hoist: mps(0.5),
          lift: m(2),
        },
      },
      { op: "add_object", object: { kind: "sink", id: "exit", name: "Drop" } },
      { op: "connect", from: "src", to: "crane" },
      { op: "connect", from: "crane", to: "exit" },
      {
        op: "set_layout",
        objectId: "crane",
        placement: { x: 10, y: 5, rotation: 0, size: { width: 20, depth: 10, height: 6 } },
      },
    ]).then(
      () => expect.unreachable("an unplaced pickup must be reported"),
      (e: Error) =>
        expect(e.message).toContain(
          'Crane \\"Crane\\" needs \\"Pickup\\" placed on the floor plan',
        ),
    );
    await apply([
      { op: "set_layout", objectId: "src", placement: box(4, 2) },
      { op: "set_layout", objectId: "exit", placement: box(16, 8) },
    ]);
    expect((await call("model_validate")).ok).toBe(true);
    const run = await call("simulation_start", {
      horizon: { value: 200, unit: "s" },
      replications: 1,
      wait: true,
    });
    const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
    // 32 s and 72 s (storage-crane-simultaneous).
    expect(r.system.completions.mean).toBe(2);
  });
});
