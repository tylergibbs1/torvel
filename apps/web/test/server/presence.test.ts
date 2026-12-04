import {
  createSession,
  mintPresenceProof,
  newPresenceKey,
  PresenceGate,
  type Session,
} from "@torvel/commands";
import { afterEach, describe, expect, it } from "vitest";
import {
  BROWSER_PRESENCE,
  hostPresence,
  type Presence,
  type PresenceRequest,
} from "../../src/data/presence.ts";
import { ServerAgentAccess } from "../../src/data/server/agent-access.ts";
import type { ServerClient } from "../../src/data/server/client.ts";
import { LAYOUT_VERSION } from "../../src/state/panels.ts";
import { publishedWorkspace } from "../../src/state/workspace-publish.ts";
import { connect, nextState, startTestServer, type TestServer } from "./harness.ts";

let server: TestServer | null = null;
let client: ServerClient | null = null;
afterEach(async () => {
  client?.close();
  await server?.stop();
  server = null;
  client = null;
});

/** Stands in for the desktop main process: counts prompts, mints proofs with the server's key. */
function fakeDesktop(key: Buffer, answer: "confirm" | "cancel") {
  const prompts: PresenceRequest[] = [];
  const presence: Presence = {
    kind: "desktop",
    require: async (request) => {
      prompts.push(request);
      if (answer === "cancel") return { ok: false, reason: "cancelled" };
      const targets =
        request.action === "approval.accept" || request.action === "approval.reject"
          ? request.ids.map((id) => [request.action, id] as const)
          : request.action === "agent.copy_token"
            ? []
            : [[request.action, null] as const];
      return {
        ok: true,
        presence: "verified",
        proofs: targets.map(([command, target]) =>
          mintPresenceProof(key, { command, target, method: "touch_id", presence: "verified" }),
        ),
      };
    },
  };
  return { presence, prompts };
}

async function desktopServer() {
  const key = newPresenceKey();
  const session = createSession({ presence: new PresenceGate(key) });
  await session.dispatch("sample.open", { name: "production-line" }, { kind: "gui" });
  session.agentPolicy = {
    granted: new Set(["read", "write"]),
    requireApproval: new Set(["write"]),
  };
  server = await startTestServer({ session });
  client = connect(server.endpoint);
  return { key, session, client };
}

function propose(session: Session, value: number) {
  const pending = new Promise<string>((resolve) => {
    const off = session.events.on((e) => {
      if (e.type === "approval.pending") {
        off();
        resolve(e.approval.id);
      }
    });
  });
  const call = session.dispatch(
    "model.apply",
    {
      expectedRevision: session.revision,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value }],
    },
    { kind: "mcp", client: "claude" },
  );
  void call.catch(() => null);
  return { pending, call };
}

describe("GUI approvals with human presence", () => {
  it("catches up on approvals raised while the connection was down", async () => {
    // Regression: the feed followed pushes only, so an approval raised during an outage never
    // appeared, and one resolved during it stayed on screen with an Accept that failed.
    const { session, client } = await desktopServer();
    const agents = new ServerAgentAccess(client, client.url, BROWSER_PRESENCE);
    await agents.load();
    const { port } = server?.server ?? { port: 0 };
    const token = server?.endpoint.token ?? "";
    const lost = nextState(client, "reconnecting");
    await server?.stop();
    await lost;
    const { pending } = propose(session, 4);
    const id = await pending;
    const seen = new Promise<void>((resolve) => {
      const off = agents.subscribeActivity((activity) => {
        if (activity.some((a) => a.id === id)) {
          off();
          resolve();
        }
      });
    });
    server = await startTestServer({ session, port, token });
    await seen;
  });

  it("a cancelled OS prompt leaves the agent's change pending", async () => {
    const { key, session, client } = await desktopServer();
    const { presence } = fakeDesktop(key, "cancel");
    const agents = new ServerAgentAccess(client, client.url, presence);
    const { pending } = propose(session, 3);
    const id = await pending;
    await expect(agents.accept(id)).rejects.toMatchObject({ code: "presence_required" });
    expect(session.approvals.list().map((a) => a.id)).toEqual([id]);
  });

  it("the browser stand-in cannot approve on a desktop server: the server asks for a proof", async () => {
    const { session, client } = await desktopServer();
    const agents = new ServerAgentAccess(client, client.url, BROWSER_PRESENCE);
    const { pending } = propose(session, 3);
    await expect(agents.accept(await pending)).rejects.toMatchObject({
      code: "presence_required",
    });
  });

  it("Accept all asks once and accepts every change", async () => {
    const { key, session, client } = await desktopServer();
    const { presence, prompts } = fakeDesktop(key, "confirm");
    const agents = new ServerAgentAccess(client, client.url, presence);
    const first = propose(session, 3);
    const a = await first.pending;
    await agents.decide([a], "accept");
    await first.call;
    const second = propose(session, 4);
    const third = propose(session, 5);
    const ids = [await second.pending, await third.pending];
    await agents.decide(ids, "reject");
    expect(prompts).toEqual([
      { action: "approval.accept", ids: [a] },
      { action: "approval.reject", ids },
    ]);
    expect(session.approvals.list()).toEqual([]);
  });

  it("decides each approval once, whichever surfaces ask at the same time", async () => {
    // Regression: the feed row, Accept all and the toast each kept their own busy flag, so two of
    // them could send the same decision and the second failed with not_found.
    const { key, session, client } = await desktopServer();
    const { presence, prompts } = fakeDesktop(key, "confirm");
    const agents = new ServerAgentAccess(client, client.url, presence);
    const { pending, call } = propose(session, 3);
    const id = await pending;
    await Promise.all([agents.accept(id), agents.decide([id], "reject")]);
    await expect(call).resolves.toMatchObject({ ok: true });
    expect(prompts).toEqual([{ action: "approval.accept", ids: [id] }]);
  });

  it("creating a token asks for presence first", async () => {
    const { key, client, session } = await desktopServer();
    const { presence, prompts } = fakeDesktop(key, "confirm");
    const agents = new ServerAgentAccess(client, client.url, presence);
    await agents.createToken("claude", ["read", "write"], ["write"]);
    expect(prompts).toEqual([{ action: "agent.create_token" }]);
    expect(session.agentTokens.list().map((t) => t.name)).toEqual(["claude"]);
  });
});

describe("presence from the host", () => {
  it("is the desktop bridge when it exists, else the browser stand-in", () => {
    expect(hostPresence({}).kind).toBe("browser");
    expect(hostPresence({ torvel: { requirePresence: async () => null } }).kind).toBe("desktop");
  });
});

describe("published workspace", () => {
  it("lists open panels, the view, selection, scenario and run state", () => {
    const w = publishedWorkspace(
      {
        tab: "layout",
        selection: ["proc_assembly"],
        scenario: "baseline",
        panels: {
          version: LAYOUT_VERSION,
          panels: {
            properties: { size: 320, collapsed: false },
            dock: { size: 192, collapsed: true },
            projects: { size: 248, collapsed: false },
          },
        },
      },
      null,
    );
    expect(w).toEqual({
      view: "layout",
      selection: ["proc_assembly"],
      panels: ["projects", "properties"],
      scenario: "baseline",
      run: { status: "none", time: null },
    });
  });
});
