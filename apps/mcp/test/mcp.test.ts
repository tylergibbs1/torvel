import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, policy, type Session } from "@unbuilt/commands";
import { type RunningServer, startServer } from "@unbuilt/server";
import { afterEach, describe, expect, it } from "vitest";
import { type CommandBackend, createMcpServer, localBackend, remoteBackend } from "../src/index.ts";

async function connect(backend: CommandBackend) {
  const server = await createMcpServer({ backend });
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
    const client = await connect(localBackend(createSession()));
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
    for (const tool of tools) {
      expect(tool.outputSchema?.type, tool.name).toBe("object");
      expect(tool.description, tool.name).toMatch(/^Use /);
      expect(tool.description, tool.name).toMatch(/\nExample input: \{/);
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
    const entries = session.audit.list(10);
    expect(entries.at(-1)).toMatchObject({
      actor: "mcp:test-agent",
      command: "sample.open",
      ok: true,
    });
  });

  it("serves the project and catalog as resources", async () => {
    const session = createSession();
    await openSample(session);
    const client = await connect(localBackend(session));
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(["unbuilt://project", "unbuilt://catalog"]);
    const project = await client.readResource({ uri: "unbuilt://project" });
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
