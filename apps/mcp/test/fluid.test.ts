import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, policy } from "@torvel/commands";
import { describe, expect, it } from "vitest";
import { createMcpServer, localBackend } from "../src/index.ts";

// Fluid and bulk through MCP: a tank network and a bag filler built with model_apply alone,
// validation naming what a fluid connection needs, and runs that match the hand-worked fixtures
// (packages/fixtures/src/reference/fluid.ts).

// biome-ignore lint/suspicious/noExplicitAny: tool results are JSON the assertions inspect.
type Json = any;

async function setup() {
  const session = createSession({ agentPolicy: policy(["write", "run"], []) });
  await session.dispatch("project.new", { name: "Fluid" }, { kind: "gui" });
  const server = await createMcpServer({ backend: localBackend(session), toolset: "all" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "fluid", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Json> => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text?: string }[])[0]?.text ?? "null";
    if (r.isError) throw new Error(`${name}: ${text}`);
    return r.structuredContent ?? JSON.parse(text);
  };
  const apply = async (ops: unknown[]) =>
    call("model_apply", { expectedRevision: (await call("project_info")).revision, ops });
  return { call, apply };
}

const L = (value: number) => ({ value, unit: "L" });
const lps = (value: number) => ({ value, unit: "L/s" });
const add = (object: object) => ({ op: "add_object", object });
const link = (from: string, to: string) => ({ op: "connect", from, to });

async function runFor(
  call: (n: string, a?: Record<string, unknown>) => Promise<Json>,
  seconds: number,
) {
  const run = await call("simulation_start", {
    horizon: { value: seconds, unit: "s" },
    replications: 1,
    wait: true,
  });
  return call("results_get", { runId: run.runId, responseFormat: "concise" });
}

describe("fluid through MCP", () => {
  it("builds a threshold-switched tank by its labels and runs it as the fixture says", async () => {
    const { call, apply } = await setup();
    await apply([
      add({ kind: "Bulk supply", id: "water", name: "Water", product: "water" }),
      add({ kind: "Valve", id: "v_in", name: "Inlet", maxRate: lps(3) }),
      add({
        kind: "Tank",
        id: "t",
        name: "Tank",
        capacity: L(100),
        thresholds: [
          { kind: "high", level: L(80), actions: [{ valve: "v_in", opening: 0 }] },
          { kind: "low", level: L(20), actions: [{ valve: "v_in", opening: 1 }] },
        ],
      }),
      add({ kind: "Pipe", id: "p_out", name: "Outlet", maxRate: lps(1) }),
      add({ kind: "Bulk drain", id: "d", name: "Drain" }),
      link("water", "v_in"),
      link("v_in", "t"),
      link("t", "p_out"),
      link("p_out", "d"),
    ]);
    expect((await call("model_validate")).ok).toBe(true);
    // fluid-threshold-valve: open 100 s of 240, so 300 L in, 240 L out, 60 L left.
    const r = await runFor(call, 240);
    const metrics = (id: string) => r.objects.find((o: Json) => o.id === id).metrics;
    expect(metrics("v_in").amountOut).toEqual({ mean: 300, ci95: null, unit: "L" });
    expect(metrics("d").amountIn.mean).toBe(240);
    expect(metrics("t").levelMean.unit).toBe("L");
  });

  it("names the missing pipe between a supply and a tank", async () => {
    const { apply } = await setup();
    await expect(
      apply([
        add({ kind: "bulkSupply", id: "s", name: "Supply", product: "water" }),
        add({ kind: "tank", id: "t", name: "Tank", capacity: L(10) }),
        link("s", "t"),
      ]),
    ).rejects.toThrow(/Bulk supply \\"Supply\\" connects to Tank \\"Tank\\" directly; put a pipe/);
  });
});
