import { TooltipProvider } from "@torvel/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerClient } from "../../src/data/server/client.ts";
import { ServerWorkspaceSource } from "../../src/data/server/server-source.ts";
import type { AgentActivity } from "../../src/data/types.ts";
import { diffLine } from "../../src/workspace/agent/approval-toasts.tsx";
import { DiffList } from "../../src/workspace/agent/DiffList.tsx";
import { connect, startTestServer, type TestServer } from "./harness.ts";

let server: TestServer | null = null;
let client: ServerClient | null = null;
afterEach(async () => {
  client?.close();
  await server?.stop();
  server = null;
  client = null;
});

/**
 * What a model id or contract word looks like on screen: `proc_cutting`, `c_delay_rework_q_buffer`,
 * `processTime`, `processor "…"`. None of these may reach a user.
 */
const ID_LIKE = [
  /\b[a-z]+_[a-z0-9_]+\b/,
  /\b[a-z]+[A-Z][A-Za-z]*\b/,
  /\b(processor|transportLink|resourcePool|router)\b/,
];
const leaks = (text: string) =>
  ID_LIKE.filter((re) => re.test(text)).map((re) => text.match(re)?.[0]);

const visible = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

async function setup() {
  server = await startTestServer();
  client = connect(server.endpoint);
  const source = new ServerWorkspaceSource(client);
  const loaded = await source.loadProject();
  return { server, source, loaded };
}

function until<T>(subscribe: (l: (v: T) => void) => () => void, ok: (v: T) => boolean): Promise<T> {
  return new Promise((resolve) => {
    const off = subscribe((v) => {
      if (!ok(v)) return;
      queueMicrotask(() => off());
      resolve(v);
    });
  });
}

describe("model words on screen, never ids", () => {
  it("Problems messages for a broken sample name blocks, not ids or contract kinds", async () => {
    const { source, loaded } = await setup();
    const doc = loaded.document;
    // Keep only the router's own outputs (the editor will not save a router without them), so
    // the server reports the rest: unconnected outputs, blocks nothing reaches.
    const broken = {
      ...doc,
      connections: doc.connections.filter((c) => doc.blocks[c.from]?.kind === "router"),
    };
    const problems = await source.validate(broken);
    expect(problems.length).toBeGreaterThan(3);
    for (const p of problems) expect(leaks(p.message), p.message).toEqual([]);
  });

  it("agent diffs and approval toasts read in block names, field labels and units", async () => {
    const { source, server } = await setup();
    const agents = source.agents;
    await agents.createToken("claude", ["read", "write"], ["write"]);
    await source.getAgentActivity();
    const pending = until<readonly AgentActivity[]>(
      (l) => agents.subscribeActivity(l),
      (a) => a.some((x) => x.status === "proposed"),
    );
    const doc = server.session.requireDoc().files.project.model;
    const rework = doc.connections.find((c) => c.from === "delay_rework") ?? doc.connections[0];
    if (rework === undefined) throw new Error("sample changed");
    void server.session
      .dispatch(
        "model.apply",
        {
          expectedRevision: server.session.revision,
          ops: [
            { op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 },
            {
              op: "set_parameter",
              objectId: "proc_cutting",
              path: ["processTime"],
              value: { kind: "triangular", min: 2, mode: 3, max: 5, unit: "min" },
            },
            { op: "disconnect", id: rework.id },
          ],
        },
        { kind: "mcp", client: "claude" },
      )
      .catch(() => null);
    const proposal = (await pending).find((a) => a.status === "proposed");
    if (proposal === undefined) throw new Error("no proposal");
    expect(proposal.diff).toContainEqual(
      expect.objectContaining({ object: "Assembly", field: "Servers", before: "2", after: "3" }),
    );
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <DiffList rows={proposal.diff} />
      </TooltipProvider>,
    );
    const text = `${visible(html)} ${diffLine([proposal], 10)}`;
    expect(text).toContain("triangular(2, 3, 5) min");
    expect(text).toContain("→");
    expect(leaks(text), text).toEqual([]);
  });
});
