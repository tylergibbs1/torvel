import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, policy, type Session } from "@torvel/commands";
import { type RunningServer, startServer } from "@torvel/server";
import { afterEach, describe, expect, it } from "vitest";
import {
  type CommandBackend,
  createMcpServer,
  localBackend,
  META_TOOLS,
  remoteBackend,
  type Toolset,
} from "../src/index.ts";

async function connect(backend: CommandBackend, toolset: Toolset = "core") {
  const server = await createMcpServer({ backend, toolset });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const text = (r: Awaited<ReturnType<Client["callTool"]>>) =>
  JSON.parse((r.content as { text: string }[])[0]?.text ?? "null") as Record<string, unknown>;

async function openSample(session: Session) {
  await session.dispatch("sample.open", { name: "warehouse" }, { kind: "gui" });
}

let running: RunningServer | null = null;
afterEach(async () => {
  await running?.close();
  running = null;
});

/** A server whose GUI issued an agent token with `scopes`; returns the token. */
async function serverWithAgent(session: Session, scopes: string[], requireApproval: string[]) {
  running = await startServer({ session });
  const created = await session.dispatch(
    "agent.create_token",
    { name: "claude", scopes, requireApproval },
    { kind: "gui" },
  );
  if (!created.ok) throw new Error(created.error.message);
  return { server: running, token: (created.output as { token: string }).token };
}

describe("mcp server", () => {
  it("lists registry tools with scopes, annotations, output schemas and no GUI-only commands", async () => {
    const client = await connect(localBackend(createSession()), "all");
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("model_apply");
    expect(names).toContain("catalog_list");
    expect(names).not.toContain("approval_accept");
    expect(names).not.toContain("agent_create_token");
    const apply = tools.find((t) => t.name === "model_apply");
    expect(apply?.annotations?.readOnlyHint).toBe(false);
    expect(apply?.description).toContain("--allow write");
    expect(apply?.inputSchema.type).toBe("object");
    // MCP clients validate output with a draft-07 validator, which reads a 2020-12 tuple
    // (`prefixItems` with `items: false`) as "no items allowed"; z.tuple must not reach outputs.
    for (const tool of tools) {
      expect(JSON.stringify(tool.outputSchema ?? {}), tool.name).not.toContain("prefixItems");
    }
    const meta = new Set(META_TOOLS.map((t) => t.name));
    for (const tool of tools.filter((t) => !meta.has(t.name))) {
      expect(tool.outputSchema?.type, tool.name).toBe("object");
      expect(tool.description, tool.name).toMatch(/^Use /);
      expect(tool.description, tool.name).toMatch(/\nExample input \([^)]+\): \{/);
    }
  });

  it("returns structuredContent that the SDK client validates against outputSchema", async () => {
    const session = createSession();
    await openSample(session);
    const client = await connect(localBackend(session));
    await client.listTools();
    for (const name of ["project_info", "model_inspect", "session_whoami", "results_list"]) {
      const r = await client.callTool({ name, arguments: {} });
      expect(r.isError, name).toBeFalsy();
      expect(r.structuredContent, name).toEqual(text(r));
    }
    const info = await client.callTool({ name: "project_info", arguments: {} });
    expect(info.structuredContent).toMatchObject({ open: true, name: "Warehouse" });
  });

  it("is read-only by default: write tools are refused without scope", async () => {
    const session = createSession();
    await openSample(session);
    const client = await connect(localBackend(session));
    const info = await client.callTool({ name: "project_info", arguments: {} });
    expect(info.isError).toBeFalsy();
    const write = await client.callTool({
      name: "model_apply",
      arguments: { expectedRevision: 1, ops: [{ op: "remove_object", id: "q_dock" }] },
    });
    expect(write.isError).toBe(true);
    expect(text(write)).toMatchObject({ error: { code: "permission_denied" } });
    expect(session.requireDoc().files.project.model.objects.some((o) => o.id === "q_dock")).toBe(
      true,
    );
  });

  it("records the MCP client as the actor of granted writes", async () => {
    const session = createSession({ agentPolicy: policy(["write"]) });
    const client = await connect(localBackend(session));
    await client.callTool({ name: "sample_open", arguments: { name: "warehouse" } });
    const { entries } = session.audit.page(10);
    expect(entries[0]).toMatchObject({
      actor: "mcp:test-agent",
      command: "sample.open",
      ok: true,
    });
  });

  it("draws space markup with model_apply and routes a Move To along it", async () => {
    const session = createSession({ agentPolicy: policy(["write"]) });
    const client = await connect(localBackend(session));
    await client.callTool({ name: "project_new", arguments: { name: "Mezzanine" } });
    const revision = session.revision;
    const box = { width: 2, depth: 2, height: 1 };
    const r = await client.callTool({
      name: "model_apply",
      arguments: {
        expectedRevision: revision,
        ops: [
          { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
          {
            op: "add_object",
            object: {
              kind: "Source",
              id: "src",
              name: "In",
              entityType: "part",
              interarrival: { kind: "constant", value: 60, unit: "s" },
            },
            placement: { x: 0, y: 0, size: box },
          },
          {
            op: "add_object",
            object: {
              kind: "Move To",
              id: "carry",
              name: "Carry",
              travel: { kind: "network", speed: { value: 1, unit: "m/s" } },
              capacity: { kind: "unbounded" },
            },
          },
          {
            op: "add_object",
            object: { kind: "Sink", id: "out", name: "Out" },
            placement: { x: 10, y: 6, level: "mezz", size: box },
          },
          { op: "connect", from: "src", to: "carry" },
          { op: "connect", from: "carry", to: "out" },
          {
            op: "set_markup",
            item: { kind: "level", level: { id: "mezz", name: "Mezzanine", elevation: 4 } },
          },
          {
            op: "set_markup",
            item: {
              kind: "network",
              network: {
                id: "floors",
                name: "Floors",
                nodes: [
                  { id: "a", x: 0, y: 0 },
                  { id: "l0", x: 10, y: 0 },
                  { id: "l1", x: 10, y: 0, level: "mezz" },
                  { id: "s", x: 10, y: 6, level: "mezz" },
                ],
                segments: [
                  { id: "aisle", kind: "path", from: "a", to: "l0" },
                  {
                    id: "lift",
                    kind: "lift",
                    from: "l0",
                    to: "l1",
                    speed: { value: 0.5, unit: "m/s" },
                  },
                  { id: "mezz_aisle", kind: "path", from: "l1", to: "s" },
                ],
              },
            },
          },
        ],
      },
    });
    expect(r.isError).toBeFalsy();
    const out = r.structuredContent as { validation: { errors: number } };
    expect(out.validation.errors).toBe(0);
    expect(session.requireDoc().files.layout.networks[0]?.segments).toHaveLength(3);
  });

  it("pages audit_list for agents: 20 newest by default, then older pages by cursor", async () => {
    const session = createSession();
    for (let i = 0; i < 25; i++) await session.dispatch("project.info", {}, { kind: "cli" });
    const client = await connect(localBackend(session));
    const first = text(await client.callTool({ name: "audit_list", arguments: {} })) as {
      entries: { seq: number }[];
      nextCursor: string | null;
    };
    const seqs = first.entries.map((e) => e.seq);
    expect(seqs).toHaveLength(20);
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
    const rest = text(
      await client.callTool({ name: "audit_list", arguments: { cursor: first.nextCursor } }),
    ) as { entries: { seq: number }[]; nextCursor: string | null };
    const oldest = seqs.at(-1) ?? 0;
    expect(rest.entries.map((e) => e.seq)).toEqual(
      Array.from({ length: oldest - 1 }, (_, i) => oldest - 1 - i),
    );
    expect(rest.nextCursor).toBeNull();
  });

  it("connects on a later request after the first one could not reach the backend", async () => {
    const session = createSession();
    const local = localBackend(session);
    let reachable = false;
    const flaky: CommandBackend = {
      ...local,
      forClient: (name) => {
        const caller = local.forClient(name);
        return {
          call: (command, input) =>
            reachable ? caller.call(command, input) : Promise.reject(new Error("unreachable")),
        };
      },
    };
    const client = await connect(flaky);
    await expect(client.listTools()).rejects.toThrow(/unreachable/);
    reachable = true;
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  });

  it("serves the project, catalog and design system as resources", async () => {
    const session = createSession();
    await openSample(session);
    const client = await connect(localBackend(session));
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual([
      "torvel://model",
      "torvel://project",
      "torvel://catalog",
      "torvel://design",
    ]);
    const project = await client.readResource({ uri: "torvel://project" });
    const body = JSON.parse((project.contents[0] as { text: string }).text);
    expect(body.project.name).toBe("Warehouse");
  });
});

describe("mcp --connect with an agent token", () => {
  it("gets exactly the token's scopes and acts under the token's name", async () => {
    const session = createSession();
    await openSample(session);
    const { server, token } = await serverWithAgent(session, ["write"], []);
    const seen: string[] = [];
    session.events.on((e) => {
      if (e.type === "revision.changed") seen.push(e.actor);
    });
    const client = await connect(remoteBackend(server.url, token));
    const { tools } = await client.listTools();
    const start = tools.find((t) => t.name === "simulation_start");
    expect(start?.description).toContain("Not granted to mcp:claude");
    const whoami = await client.callTool({ name: "session_whoami", arguments: {} });
    expect(whoami.structuredContent).toEqual({
      actor: "mcp:claude",
      granted: ["read", "write"],
      requireApproval: [],
      presenceProtected: false,
    });
    const edit = await client.callTool({
      name: "model_apply",
      arguments: {
        expectedRevision: session.revision,
        ops: [{ op: "set_parameter", objectId: "q_dock", path: ["name"], value: "Dock" }],
      },
    });
    expect(edit.isError).toBeFalsy();
    expect(seen).toEqual(["mcp:claude"]);
    const run = await client.callTool({ name: "simulation_start", arguments: {} });
    expect(text(run)).toMatchObject({ error: { code: "permission_denied" } });
  });

  it("refuses to run with the GUI's own token", async () => {
    const session = createSession();
    running = await startServer({ session });
    const client = await connect(remoteBackend(running.url, running.token));
    await expect(client.listTools()).rejects.toThrow(/not as an agent/);
  });
});
