import { afterEach, describe, expect, it } from "vitest";
import type { ServerClient } from "../../src/data/server/client.ts";
import { ServerWorkspaceSource } from "../../src/data/server/server-source.ts";
import { keepMine, useCollab, wireCollaboration } from "../../src/state/collab-store.ts";
import { createModelStore } from "../../src/state/model-store.ts";
import { connect, startTestServer, type TestServer } from "./harness.ts";

let server: TestServer | null = null;
let client: ServerClient | null = null;
afterEach(async () => {
  client?.close();
  await server?.stop();
  server = null;
  client = null;
  useCollab.setState({ conflict: null, busy: false });
});

async function setup() {
  server = await startTestServer();
  client = connect(server.endpoint);
  const source = new ServerWorkspaceSource(client, { scheduleFrame: () => () => {} });
  const store = createModelStore(await source.loadProject());
  wireCollaboration(source, store);
  return { server, source, store };
}

/** Resolves once `ok` holds for the store's state, checked on every update (no clock polling). */
function until<S>(
  store: { getState: () => S; subscribe: (listener: (state: S) => void) => () => void },
  ok: (state: S) => boolean,
): Promise<void> {
  return new Promise((resolve) => {
    if (ok(store.getState())) return resolve();
    const stop = store.subscribe((state) => {
      if (!ok(state)) return;
      stop();
      resolve();
    });
  });
}

const agentEdit = (server: TestServer, objectId: string, value: number) =>
  server.session.dispatch(
    "model.apply",
    {
      expectedRevision: server.session.revision,
      ops: [{ op: "set_parameter", objectId, path: ["capacity"], value }],
    },
    { kind: "cli" },
  );

const servers = (doc: { blocks: Record<string, unknown> }, id: string) =>
  (doc.blocks[id] as { servers?: number } | undefined)?.servers;

describe("following the shared model", () => {
  it("shows another actor's change at once when the editor has no unsaved edits", async () => {
    const { server, store } = await setup();
    await agentEdit(server, "proc_assembly", 3);
    await until(store, (s) => servers(s.history.present, "proc_assembly") === 3);
    expect(store.getState().project.revision).toBe(server.session.revision);
    expect(useCollab.getState().conflict).toBeNull();
  });

  it("holds the change as a conflict while the editor has edits, then keeps both", async () => {
    const { server, source, store } = await setup();
    store.getState().update("proc_cutting", "processor", "Servers", (b) => ({ ...b, servers: 2 }));
    await agentEdit(server, "proc_assembly", 3);
    await until(useCollab, (s) => s.conflict !== null);
    expect(servers(store.getState().history.present, "proc_assembly")).not.toBe(3);

    await keepMine(source, store);
    const doc = store.getState().history.present;
    expect(servers(doc, "proc_assembly")).toBe(3);
    expect(servers(doc, "proc_cutting")).toBe(2);
    expect(useCollab.getState().conflict).toBeNull();
  });
});
