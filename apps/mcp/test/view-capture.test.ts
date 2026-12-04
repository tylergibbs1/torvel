import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSession, type Session, type ViewCaptureRequest } from "@torvel/commands";
import { describe, expect, it } from "vitest";
import { CORE_TOOLS, createMcpServer, localBackend, type Toolset } from "../src/index.ts";

/** A 1×1 PNG. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

async function connect(session: Session, toolset: Toolset = "core") {
  const server = await createMcpServer({ backend: localBackend(session), toolset });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

async function warehouse(options: Parameters<typeof createSession>[0] = {}) {
  const session = createSession(options);
  await session.dispatch("sample.open", { name: "warehouse" }, { kind: "gui" });
  return session;
}

/**
 * Stands in for the app: says a window is open and answers each capture request through the
 * GUI-only reply command, the way the web client does over its WebSocket.
 */
function fakeGui(session: Session, answer: "png" | "silent" = "png") {
  const requests: ViewCaptureRequest[] = [];
  const detach = session.views.attach();
  const off = session.events.on((e) => {
    if (e.type !== "view.capture_requested") return;
    requests.push(e.request);
    if (answer === "silent") return;
    void session.dispatch(
      "view.capture_reply",
      {
        requestId: e.requestId,
        result: {
          ok: true,
          image: { mimeType: "image/png", data: PNG, width: 1, height: 1 },
          caption: {
            view: "process",
            camera: { kind: "flowchart", x: -12, y: 40, zoom: 0.8 },
            selection: ["q_dock"],
            run: { status: "paused", time: 3600 },
            visible: ["q_dock", "not_in_model"],
          },
        },
      },
      { kind: "gui" },
    );
  });
  return {
    requests,
    close: () => {
      off();
      detach();
    },
  };
}

type Content = { type: string; text?: string; data?: string; mimeType?: string }[];

describe("view_capture", () => {
  it("is read-only, named in the instructions, and outside the eight core tools", async () => {
    expect(CORE_TOOLS).not.toContain("view_capture");
    const client = await connect(await warehouse(), "all");
    expect(client.getInstructions()).toContain("view_capture");
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "view_capture");
    expect(tool?.annotations?.readOnlyHint).toBe(true);
    // The image travels as an image block; the declared output never carries the pixels.
    expect(JSON.stringify(tool?.outputSchema)).not.toContain('"data"');
  });

  it("returns the open view as an image block with a caption naming what is on screen", async () => {
    const session = await warehouse();
    const gui = fakeGui(session);
    const client = await connect(session);
    const r = await client.callTool({
      name: "view_capture",
      arguments: { maxWidth: 800, focus: { kind: "objects", ids: ["q_dock"] } },
    });
    gui.close();
    expect(r.isError).toBeFalsy();
    expect(gui.requests).toEqual([
      { maxWidth: 800, format: "png", focus: { kind: "objects", ids: ["q_dock"] } },
    ]);
    const content = r.content as Content;
    expect(content[0]).toEqual({ type: "image", data: PNG, mimeType: "image/png" });
    const caption = JSON.parse(content[1]?.text ?? "null");
    const dock = session.requireDoc().files.project.model.objects.find((o) => o.id === "q_dock");
    expect(caption).toMatchObject({
      image: { mimeType: "image/png", width: 1, height: 1 },
      caption: {
        view: "process",
        camera: { kind: "flowchart", zoom: 0.8 },
        selection: [{ id: "q_dock", name: dock?.name }],
        run: { status: "paused", time: 3600 },
        visible: [
          { id: "q_dock", name: dock?.name },
          { id: "not_in_model", name: null },
        ],
      },
    });
    expect(JSON.stringify(r.structuredContent)).not.toContain(PNG);
    // Logged in agent activity like any other agent read; the pixels are not.
    const entry = session.audit.page(10).entries.find((e) => e.command === "view.capture");
    expect(entry).toMatchObject({ actor: "mcp:test-agent", scope: "read", ok: true });
    expect(JSON.stringify(entry)).not.toContain(PNG);
  });

  it("keeps the image when reached through call_command from the core listing", async () => {
    const session = await warehouse();
    const gui = fakeGui(session);
    const client = await connect(session);
    const r = await client.callTool({
      name: "call_command",
      arguments: { command: "view.capture", params: { format: "png" } },
    });
    gui.close();
    expect(r.isError).toBeFalsy();
    expect((r.content as Content)[0]).toEqual({ type: "image", data: PNG, mimeType: "image/png" });
  });

  it("without an open window, fails with no_view and a text view in its place", async () => {
    const session = await warehouse();
    const client = await connect(session);
    const r = await client.callTool({ name: "view_capture", arguments: {} });
    expect(r.isError).toBe(true);
    const { error } = JSON.parse((r.content as Content)[0]?.text ?? "null");
    expect(error.code).toBe("no_view");
    expect(error.message).toContain("Warehouse");
    expect(error.next).toContain("model_inspect");
  });

  it("fails with no_view when the window does not answer in time", async () => {
    const session = await warehouse({ viewCaptureTimeoutMs: 50 });
    const gui = fakeGui(session, "silent");
    const client = await connect(session);
    const r = await client.callTool({ name: "view_capture", arguments: {} });
    gui.close();
    expect(r.isError).toBe(true);
    expect((r.content as Content)[0]?.text).toContain('"no_view"');
  });

  it("refuses focus on objects the model does not have, naming them", async () => {
    const session = await warehouse();
    const gui = fakeGui(session);
    const client = await connect(session);
    const r = await client.callTool({
      name: "view_capture",
      arguments: { focus: { kind: "objects", ids: ["nope"] } },
    });
    gui.close();
    expect(r.isError).toBe(true);
    expect((r.content as Content)[0]?.text).toContain("nope");
    expect(gui.requests).toEqual([]);
  });

  it("rejects a region outside the view at the boundary", async () => {
    const session = await warehouse();
    const gui = fakeGui(session);
    const client = await connect(session);
    const r = await client.callTool({
      name: "view_capture",
      arguments: { focus: { kind: "region", x: 0.8, y: 0, width: 0.5, height: 0.5 } },
    });
    gui.close();
    expect((r.content as Content)[0]?.text).toContain('"invalid_input"');
    expect(gui.requests).toEqual([]);
  });

  it("takes replies only from the GUI and only within the size cap", async () => {
    const session = await warehouse();
    const reply = (data: string) => ({
      requestId: "view_1",
      result: {
        ok: true,
        image: { mimeType: "image/png", data, width: 1, height: 1 },
        caption: {
          view: "process",
          camera: null,
          selection: [],
          run: { status: "none", time: null },
          visible: [],
        },
      },
    });
    const agent = await session.dispatch("view.capture_reply", reply(PNG), {
      kind: "mcp",
      client: "x",
    });
    expect(agent).toMatchObject({ ok: false, error: { code: "permission_denied" } });
    const huge = await session.dispatch("view.capture_reply", reply("A".repeat(2_000_000)), {
      kind: "gui",
    });
    expect(huge).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
