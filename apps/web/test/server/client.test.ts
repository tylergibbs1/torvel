import { afterEach, describe, expect, it } from "vitest";
import { type EventOfType, ServerClient } from "../../src/data/server/client.ts";
import { keyed } from "../../src/data/server/mapping/shared.ts";
import { connect, nextState, startTestServer, type TestServer } from "./harness.ts";

let servers: TestServer[] = [];
let clients: ServerClient[] = [];
afterEach(async () => {
  for (const c of clients) c.close();
  for (const s of servers) await s.stop();
  servers = [];
  clients = [];
});

async function setup() {
  const s = await startTestServer();
  servers.push(s);
  const client = connect(s.endpoint);
  clients.push(client);
  await client.ready();
  return { s, client };
}

describe("ServerClient against a real server", () => {
  it("correlates concurrent calls with their responses and parses outputs", async () => {
    const { client } = await setup();
    await client.call("sample.open", { name: "production-line" });
    const [info, doc, validation] = await Promise.all([
      client.call("project.info", {}),
      client.call("project.get", {}),
      client.call("model.validate", {}),
    ]);
    expect(info.open).toBe(true);
    expect(doc.project.name).toBe("Production line");
    expect(keyed(doc.layout.objects).proc_cutting?.size.height).toBe(2.2);
    expect(validation.revision).toBe(doc.revision);
  });

  it("rejects with the server's error code and issues", async () => {
    const { client } = await setup();
    await client.call("sample.open", { name: "production-line" });
    const { revision } = await client.call("project.info", {});
    const stale = client.call("model.apply", {
      expectedRevision: revision + 5,
      ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
    });
    await expect(stale).rejects.toMatchObject({ code: "conflict" });
    const invalid = client.call("model.apply", {
      expectedRevision: revision,
      ops: [{ op: "remove_object", id: "nope" }],
    });
    await expect(invalid).rejects.toMatchObject({
      code: "invalid_input",
      issues: [expect.objectContaining({ objectId: "nope" })],
    });
  });

  it("delivers typed session events: revisions, audit entries and run snapshots", async () => {
    const { client } = await setup();
    const revision = new Promise<EventOfType<"revision.changed">>((resolve) =>
      client.on("revision.changed", resolve),
    );
    const audit = new Promise<EventOfType<"audit.appended">>((resolve) =>
      client.on("audit.appended", resolve),
    );
    await client.call("sample.open", { name: "production-line" });
    expect((await revision).command).toBe("sample.open");
    expect((await audit).entry.actor).toBe("gui");

    const { jobId } = await client.call("simulation.start", { mode: "interactive", seed: 3 });
    const snapshot = new Promise<EventOfType<"run.snapshot">>((resolve) =>
      client.on("run.snapshot", resolve),
    );
    const stepped = await client.call("simulation.advance", { jobId, byMs: 600_000 });
    expect(stepped.snapshot.timeMs).toBe(600_000);
    const pushed = await snapshot;
    expect(pushed.jobId).toBe(jobId);
    expect(keyed(pushed.snapshot.objects).proc_cutting).toBeDefined();
  });

  it("never opens with a wrong token", async () => {
    const { s } = await setup();
    const bad = connect({ url: s.endpoint.url, token: "x".repeat(43) });
    clients.push(bad);
    await expect(bad.ready(300)).rejects.toMatchObject({ code: "timeout" });
    expect(bad.state).toBe("connecting");
  });

  it("reconnect() tries at once instead of waiting out a long backoff", async () => {
    const s = await startTestServer();
    servers.push(s);
    const slow = new ServerClient(s.endpoint, { initialBackoffMs: 60_000, maxBackoffMs: 60_000 });
    clients.push(slow);
    await slow.ready();
    const lost = nextState(slow, "reconnecting");
    await s.stop();
    servers = [];
    await lost;
    const again = await startTestServer({ port: s.server.port, token: s.endpoint.token });
    servers.push(again);
    const back = nextState(slow, "open");
    slow.reconnect();
    await back;
    expect(slow.state).toBe("open");
  });

  it("reconnects when the server returns, holding calls made while it was away", async () => {
    const { s, client } = await setup();
    const lost = nextState(client, "reconnecting");
    await s.stop();
    servers = [];
    await lost;
    const queued = client.call("project.info", {});
    const back = nextState(client, "open");
    const again = await startTestServer({ port: s.server.port, token: s.endpoint.token });
    servers.push(again);
    await back;
    expect((await queued).open).toBe(false);
  });
});
