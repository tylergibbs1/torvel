import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mintPresenceProof, newPresenceKey, type PresenceCommand } from "@torvel/commands";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpServer, remoteBackend } from "../src/index.ts";

const SERVER_MAIN = fileURLToPath(new URL("../../server/src/main.ts", import.meta.url));

let child: ChildProcess | null = null;
afterEach(() => {
  child?.kill("SIGKILL");
  child = null;
});

/** The real server entry point, started the way the desktop app starts it. */
async function desktopServer(key: Buffer) {
  const proc = spawn(process.execPath, [SERVER_MAIN, "--presence-key-stdin"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  child = proc;
  proc.stdin.end(`${key.toString("base64url")}\n`);
  const [line] = await new Promise<string[]>((resolve) =>
    createInterface({ input: proc.stdout }).once("line", (l) => resolve([l])),
  );
  const { port, token } = JSON.parse(line ?? "{}") as { port: number; token: string };
  const url = `http://127.0.0.1:${port}`;
  let id = 0;
  /** A request with the GUI's token, as the renderer sends it. */
  const gui = async (command: string, input: unknown, presence?: string) => {
    const res = await fetch(`${url}/rpc`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: ++id, command, input, ...(presence ? { presence } : {}) }),
    });
    return (await res.json()) as
      | { ok: true; output: Record<string, unknown> }
      | { ok: false; error: { code: string; applied?: boolean } };
  };
  return { url, token, gui };
}

const proof = (key: Buffer, command: PresenceCommand, target: string | null = null) =>
  mintPresenceProof(key, { command, target, method: "touch_id", presence: "verified" });

async function mcpClient(url: string, token: string) {
  const server = await createMcpServer({ backend: remoteBackend(url, token) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "claude", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

/**
 * Opens the GUI's event socket; once open, `next` resolves with the first `approval.pending` pushed
 * on it, so the test waits on the server's own signal instead of polling. (Wrapped in an object:
 * returning the promise itself from an async function would make opening wait for the event.)
 */
async function watchApprovals(url: string, token: string): Promise<{ next: Promise<string> }> {
  const ws = new WebSocket(`${url.replace(/^http/, "ws")}/ws`, ["torvel.v1", `bearer.${token}`]);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("event socket failed to open")), {
      once: true,
    });
  });
  const next = new Promise<string>((resolve) => {
    ws.addEventListener("message", (message) => {
      const frame = JSON.parse(String(message.data)) as {
        type: string;
        event?: { type: string; approval?: { id: string } };
      };
      if (frame.type !== "event" || frame.event?.type !== "approval.pending") return;
      ws.close();
      resolve(frame.event.approval?.id ?? "");
    });
  });
  return { next };
}

describe("agent proposes, GUI approves: presence over the real MCP path", () => {
  it("needs a fresh, single-use presence proof to create tokens and approve", async () => {
    const key = newPresenceKey();
    const { url, token, gui } = await desktopServer(key);
    await gui("sample.open", { name: "production-line" });

    const tokenInput = { name: "claude", scopes: ["write"], requireApproval: ["write"] };
    const noProof = await gui("agent.create_token", tokenInput);
    expect(noProof.ok ? null : noProof.error).toMatchObject({
      code: "presence_required",
      applied: false,
    });
    const created = await gui("agent.create_token", tokenInput, proof(key, "agent.create_token"));
    if (!created.ok) throw new Error(created.error.code);

    const agent = await mcpClient(url, created.output.token as string);
    const who = await agent.callTool({ name: "session_whoami", arguments: {} });
    expect(who.structuredContent).toMatchObject({ actor: "mcp:claude", presenceProtected: true });

    const info = await agent.callTool({ name: "project_info", arguments: {} });
    const revision = (info.structuredContent as { revision: number }).revision;
    const approvals = await watchApprovals(url, token);
    const proposal = agent.callTool({
      name: "model_apply",
      arguments: {
        expectedRevision: revision,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      },
    });
    const id = await approvals.next;
    expect(id).not.toBe("");

    const without = await gui("approval.accept", { id });
    expect(without.ok ? null : without.error.code).toBe("presence_required");
    const forged = await gui(
      "approval.accept",
      { id },
      proof(newPresenceKey(), "approval.accept", id),
    );
    expect(forged.ok ? null : forged.error.code).toBe("presence_required");

    const good = proof(key, "approval.accept", id);
    expect((await gui("approval.accept", { id }, good)).ok).toBe(true);
    const applied = await proposal;
    expect(applied.isError).toBeFalsy();

    const replay = await gui("approval.accept", { id }, good);
    expect(replay.ok ? null : replay.error.code).toBe("presence_required");
  }, 20_000);

  it("agents read what the GUI shows with workspace_get, and failed writes say applied: false", async () => {
    const key = newPresenceKey();
    const { url, gui } = await desktopServer(key);
    await gui("sample.open", { name: "production-line" });
    const created = await gui(
      "agent.create_token",
      { name: "claude", scopes: ["write"], requireApproval: [] },
      proof(key, "agent.create_token"),
    );
    if (!created.ok) throw new Error(created.error.code);
    const workspace = {
      view: "process",
      selection: ["proc_assembly"],
      panels: ["properties"],
      scenario: "baseline",
      run: { status: "none", time: null },
    };
    expect((await gui("workspace.publish", { workspace })).ok).toBe(true);

    const agent = await mcpClient(url, created.output.token as string);
    const read = await agent.callTool({ name: "workspace_get", arguments: {} });
    expect((read.structuredContent as { workspace: unknown }).workspace).toEqual(workspace);
    const { tools } = await agent.listTools();
    expect(tools.map((t) => t.name)).not.toContain("workspace_publish");

    const stale = await agent.callTool({
      name: "model_apply",
      arguments: {
        expectedRevision: 9999,
        ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
      },
    });
    expect(stale.isError).toBe(true);
    const body = JSON.parse((stale.content as { text: string }[])[0]?.text ?? "{}");
    expect(body.error).toMatchObject({ code: "conflict", applied: false });
  }, 20_000);
});
