import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { COMMANDS, catalogEntry, createSession, policy } from "@torvel/commands";
import { describe, expect, it } from "vitest";
import { CORE_TOOLS, createMcpServer, localBackend, toolInputSchema } from "../src/index.ts";

/**
 * The schema as it would be if every registry behind it had grown: one more
 * metric or kind in each name list, one more variant in each union.
 */
function grown(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(grown);
  if (typeof node !== "object" || node === null) return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "enum" && Array.isArray(v) && "x-registry" in node) out[k] = [...v, "fakeAddedName"];
    else if ((k === "oneOf" || k === "anyOf") && Array.isArray(v) && v.length > 6)
      out[k] = [
        ...(grown(v) as unknown[]),
        { type: "object", properties: { op: { const: "fake_op" } } },
      ];
    else out[k] = grown(v);
  }
  return out;
}

describe("the core listing", () => {
  const session = createSession();
  const core = COMMANDS.map((c) => catalogEntry(c, session)).filter((e) =>
    (CORE_TOOLS as readonly string[]).includes(e.name.replaceAll(".", "_")),
  );

  it("covers the registries a schema can grow with", () => {
    const all = JSON.stringify(core.map((e) => e.inputSchema));
    expect(all).toContain('"throughputPerHour"');
    expect(all).toContain('"x-registry"');
    expect(
      core.map((e) => JSON.stringify(grown(e.inputSchema)) !== JSON.stringify(e.inputSchema)),
    ).toContain(true);
  });

  it("does not grow when a metric, kind or edit op is added", () => {
    for (const entry of core) {
      const bigger = {
        ...entry,
        inputSchema: grown(entry.inputSchema) as typeof entry.inputSchema,
      };
      expect(JSON.stringify(toolInputSchema(bigger, undefined, "core")), entry.name).toBe(
        JSON.stringify(toolInputSchema(entry, undefined, "core")),
      );
    }
  });

  it("keeps the full names in the all-tools listing", () => {
    const start = core.find((e) => e.name === "simulation.start");
    if (!start) throw new Error("no simulation.start");
    expect(JSON.stringify(toolInputSchema(start, undefined, "all"))).toContain(
      '"throughputPerHour"',
    );
    expect(JSON.stringify(toolInputSchema(start, undefined, "core"))).not.toContain(
      '"throughputPerHour"',
    );
  });

  it("keeps every metric name in the all-tools listing however many there are", () => {
    const start = core.find((e) => e.name === "simulation.start");
    if (!start) throw new Error("no simulation.start");
    let schema: unknown = start.inputSchema;
    for (let i = 0; i < 40; i += 1) schema = grown(schema);
    const bigger = { ...start, inputSchema: schema as typeof start.inputSchema };
    expect(JSON.stringify(toolInputSchema(bigger, undefined, "all"))).toContain(
      '"throughputPerHour"',
    );
  });

  it("names the valid metrics when a core caller sends an unknown one", async () => {
    const agent = createSession({ agentPolicy: policy(["write", "run", "export"], []) });
    await agent.dispatch("sample.open", { name: "production-line" }, { kind: "gui" });
    const server = await createMcpServer({ backend: localBackend(agent), toolset: "core" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await Promise.all([server.connect(a), client.connect(b)]);
    const r = await client.callTool({
      name: "simulation_start",
      arguments: { expect: [{ metric: { scope: "system", metric: "throughput" } }] },
    });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain("throughputPerHour");
  });
});
