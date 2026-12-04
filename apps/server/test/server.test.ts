import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSession, type SessionEvent } from "@torvel/commands";
import { type ServerFrame, WS_BEARER_PREFIX, WS_PROTOCOL } from "@torvel/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { PushChannel, type RunningServer, startServer } from "../src/index.ts";

type Fail = { error: { code: string; message: string } };

let server: RunningServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

async function start(staticDir: string | null = null, session = createSession()) {
  server = await startServer({
    session,
    allowedOrigins: ["http://localhost:5173"],
    staticDir,
  });
  return server;
}

const rpc = (s: RunningServer, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${s.url}/rpc`, {
    method: "POST",
    headers: { authorization: `Bearer ${s.token}`, ...headers },
    body: JSON.stringify(body),
  });

function openWs(s: RunningServer, protocols: string[], headers: Record<string, string> = {}) {
  return new WebSocket(`ws://127.0.0.1:${s.port}/ws`, protocols, { headers });
}

describe("server security", () => {
  it("binds loopback and issues a long random token", async () => {
    const s = await start();
    expect(s.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(s.token.length).toBeGreaterThanOrEqual(32);
  });

  it("rejects missing and wrong tokens", async () => {
    const s = await start();
    const missing = await fetch(`${s.url}/rpc`, { method: "POST", body: "{}" });
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as Fail).error.code).toBe("unauthorized");
    const wrong = await rpc(
      s,
      { id: 1, command: "project.info" },
      { authorization: "Bearer nope" },
    );
    expect(wrong.status).toBe(401);
  });

  it("rejects foreign origins even with a valid token", async () => {
    const s = await start();
    const bad = await rpc(
      s,
      { id: 1, command: "project.info" },
      { origin: "https://evil.example" },
    );
    expect(bad.status).toBe(403);
    const good = await rpc(
      s,
      { id: 1, command: "project.info" },
      { origin: "http://localhost:5173" },
    );
    expect(good.status).toBe(200);
  });

  it("refuses WebSocket upgrades without a token or from a bad origin", async () => {
    const s = await start();
    const failed = (ws: WebSocket) =>
      new Promise<boolean>((resolve) => {
        ws.on("open", () => resolve(false));
        ws.on("error", () => resolve(true));
      });
    expect(await failed(openWs(s, [WS_PROTOCOL]))).toBe(true);
    expect(
      await failed(
        openWs(s, [WS_PROTOCOL, `${WS_BEARER_PREFIX}${s.token}`], {
          origin: "https://evil.example",
        }),
      ),
    ).toBe(true);
  });

  it("does not serve files outside the static root", async () => {
    const root = await mkdtemp(join(tmpdir(), "torvel-static-"));
    await writeFile(join(root, "index.html"), "<p>app</p>");
    const s = await start(root);
    const traversal = await fetch(`${s.url}/..%2f..%2fetc%2fpasswd`);
    expect(await traversal.text()).toBe("<p>app</p>");
    expect((await fetch(`${s.url}/.env`)).status).toBe(404);
  });
});

describe("server protocol", () => {
  it("answers envelopes over HTTP with shared error codes", async () => {
    const s = await start();
    const opened = await (
      await rpc(s, { id: "a", command: "sample.open", input: { name: "warehouse" } })
    ).json();
    expect(opened).toMatchObject({ id: "a", ok: true, output: { revision: 1 } });
    const bad = await (
      await rpc(s, {
        id: "b",
        command: "model.apply",
        input: { expectedRevision: 0, ops: [{ op: "remove_object", id: "x" }] },
      })
    ).json();
    expect(bad).toMatchObject({ id: "b", ok: false, error: { code: "conflict" } });
    const envelope = (await (await rpc(s, { nope: true })).json()) as Fail;
    expect(envelope.error.code).toBe("invalid_input");
  });

  it("refuses an envelope actor that does not match the credential", async () => {
    const s = await start();
    const r = (await (
      await rpc(s, { id: 2, actor: "mcp:claude", command: "project.info", input: {} })
    ).json()) as Fail;
    expect(r.error.code).toBe("permission_denied");
    const same = await (await rpc(s, { id: 3, actor: "gui", command: "project.info" })).json();
    expect(same).toMatchObject({ ok: true });
  });

  it("pushes revision, audit and response frames over the WebSocket", async () => {
    const s = await start();
    const ws = openWs(s, [WS_PROTOCOL, `${WS_BEARER_PREFIX}${s.token}`]);
    const frames: ServerFrame[] = [];
    await new Promise((resolve) => ws.on("open", resolve));
    expect(ws.protocol).toBe(WS_PROTOCOL);
    const response = new Promise<void>((resolve) =>
      ws.on("message", (d) => {
        const f = JSON.parse(d.toString()) as ServerFrame;
        frames.push(f);
        if (f.type === "response") resolve();
      }),
    );
    ws.send(JSON.stringify({ id: 7, command: "sample.open", input: { name: "warehouse" } }));
    await response;
    ws.close();
    const types = frames.map((f) => (f.type === "event" ? f.event.type : "response"));
    expect(types).toEqual(["revision.changed", "audit.appended", "response"]);
  });
});

describe("agent tokens", () => {
  type Ok<T> = { ok: true; output: T };
  const withToken = (s: RunningServer, token: string, body: unknown) =>
    rpc(s, body, { authorization: `Bearer ${token}` }).then(
      async (r) => (await r.json()) as Ok<Record<string, unknown>> & Fail,
    );

  async function agent(s: RunningServer, scopes: string[], requireApproval: string[] = []) {
    await rpc(s, { id: "o", command: "sample.open", input: { name: "warehouse" } });
    const created = (await (
      await rpc(s, {
        id: "t",
        command: "agent.create_token",
        input: { name: "claude", scopes, requireApproval },
      })
    ).json()) as Ok<{ token: string; agent: { actor: string } }>;
    expect(created.output.agent.actor).toBe("mcp:claude");
    return created.output.token;
  }

  const edit = (revision: number) => ({
    id: "e",
    command: "model.apply",
    input: {
      expectedRevision: revision,
      ops: [{ op: "set_parameter", objectId: "q_dock", path: ["name"], value: "Dock" }],
    },
  });

  it("acts as the token's agent with exactly its scopes", async () => {
    const s = await start();
    const token = await agent(s, ["run"]);
    const who = await withToken(s, token, { id: 1, command: "session.whoami" });
    expect(who.output).toEqual({
      actor: "mcp:claude",
      granted: ["read", "run"],
      requireApproval: [],
      presenceProtected: false,
    });
    const write = await withToken(s, token, edit(1));
    expect(write.error.code).toBe("permission_denied");
  });

  it("cannot spoof the gui actor or call GUI-only commands", async () => {
    const s = await start();
    const token = await agent(s, []);
    const spoof = await withToken(s, token, { ...edit(1), actor: "gui" });
    expect(spoof.error.code).toBe("permission_denied");
    expect(spoof.error.message).toContain("mcp:claude");
    const mint = await withToken(s, token, {
      id: 2,
      command: "agent.create_token",
      input: { name: "evil", scopes: ["write"] },
    });
    expect(mint.error.code).toBe("permission_denied");
  });

  it("parks approval-gated writes until the GUI accepts them", async () => {
    const session = createSession();
    const s = await start(null, session);
    const token = await agent(s, ["write"], ["write"]);
    const parked = new Promise<{ id: string; actor: string }>((resolve) => {
      session.events.on((e) => {
        if (e.type === "approval.pending") resolve(e.approval);
      });
    });
    const call = withToken(s, token, edit(1));
    const approval = await parked;
    expect(approval.actor).toBe("mcp:claude");
    const pending = approval.id;
    const accepted = await (
      await rpc(s, { id: "a", command: "approval.accept", input: { id: pending } })
    ).json();
    expect(accepted).toMatchObject({ ok: true });
    expect(await call).toMatchObject({ ok: true, output: { revision: 2 } });
  });

  it("pushes an agent's experiment to the GUI: progress and completion, with its experiment id", async () => {
    const s = await start();
    const token = await agent(s, ["run"]);
    const ws = openWs(s, [WS_PROTOCOL, `${WS_BEARER_PREFIX}${s.token}`]);
    await new Promise((resolve) => ws.on("open", resolve));
    const jobs: Extract<SessionEvent, { type: "job.progress" | "job.finished" }>[] = [];
    const finished = new Promise<void>((resolve) =>
      ws.on("message", (d) => {
        const f = JSON.parse(d.toString()) as ServerFrame;
        if (f.type !== "event") return;
        const e = f.event as SessionEvent;
        if (e.type !== "job.progress" && e.type !== "job.finished") return;
        jobs.push(e);
        if (e.type === "job.finished") resolve();
      }),
    );
    const started = await withToken(s, token, {
      id: "x",
      command: "experiment.run",
      input: {
        definition: {
          name: "Agent's comparison",
          baseline: "baseline",
          candidates: [
            { id: "c1", patches: [{ objectId: "pool_forklifts", path: ["capacity"], value: 3 }] },
          ],
          horizon: { value: 1, unit: "h" },
          warmup: { value: 0, unit: "h" },
          replications: 2,
          metrics: [{ scope: "system", metric: "throughputPerHour" }],
        },
      },
    });
    expect(started).toMatchObject({ ok: true });
    await finished;
    ws.close();
    const { jobId, experimentId } = started.output as { jobId: string; experimentId: string };
    const mine = jobs.filter((e) => e.job.jobId === jobId);
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(
      mine.every(
        (e) => e.job.kind === "experiment" && e.job.experiment?.experimentId === experimentId,
      ),
    ).toBe(true);
    expect(mine.at(-1)).toMatchObject({ type: "job.finished", job: { status: "completed" } });
  });

  it("asks the connected GUI to render view.capture, and says no_view once it is gone", async () => {
    const s = await start(null, createSession({ viewCaptureTimeoutMs: 500 }));
    const token = await agent(s, []);
    const ws = openWs(s, [WS_PROTOCOL, `${WS_BEARER_PREFIX}${s.token}`]);
    await new Promise((resolve) => ws.on("open", resolve));
    // The GUI side: answer each capture request with its own reply command.
    ws.on("message", (d) => {
      const f = JSON.parse(d.toString()) as ServerFrame;
      if (f.type !== "event" || f.event.type !== "view.capture_requested") return;
      ws.send(
        JSON.stringify({
          id: "reply",
          command: "view.capture_reply",
          input: {
            requestId: f.event.requestId,
            result: {
              ok: true,
              image: { mimeType: "image/webp", data: "UklGRg==", width: 640, height: 400 },
              caption: {
                view: "3d",
                camera: {
                  kind: "perspective",
                  position: { x: 10, y: 20, z: 30 },
                  target: { x: 0, y: 0, z: 0 },
                  fov: 40,
                },
                selection: [],
                run: { status: "none", time: null },
                visible: ["q_dock"],
              },
            },
          },
        }),
      );
    });
    const shot = await withToken(s, token, {
      id: 1,
      command: "view.capture",
      input: { format: "webp" },
    });
    expect(shot.output).toMatchObject({
      image: { mimeType: "image/webp", width: 640, height: 400 },
      caption: { view: "3d", visible: [{ id: "q_dock" }] },
    });
    const closed = new Promise((resolve) => ws.on("close", resolve));
    ws.close();
    await closed;
    // The server may see the close a moment after the client; poll with a deadline.
    const deadline = performance.now() + 5000;
    let gone = await withToken(s, token, { id: 2, command: "view.capture", input: {} });
    while (gone.error === undefined && performance.now() < deadline) {
      gone = await withToken(s, token, { id: 2, command: "view.capture", input: {} });
    }
    expect(gone.error.code).toBe("no_view");
    expect(gone.error.message).toContain("Warehouse");
  });

  it("reports its version on /health without a token", async () => {
    const s = await start();
    const health = (await (await fetch(`${s.url}/health`)).json()) as { version: string };
    expect(health.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("stops working once revoked and never opens the GUI WebSocket", async () => {
    const s = await start();
    const token = await agent(s, ["write"]);
    const ws = openWs(s, [WS_PROTOCOL, `${WS_BEARER_PREFIX}${token}`]);
    expect(
      await new Promise<boolean>((resolve) => {
        ws.on("open", () => resolve(false));
        ws.on("error", () => resolve(true));
      }),
    ).toBe(true);
    await rpc(s, { id: "r", command: "agent.revoke_token", input: { name: "claude" } });
    const after = await rpc(
      s,
      { id: 1, command: "project.info" },
      { authorization: `Bearer ${token}` },
    );
    expect(after.status).toBe(401);
  });
});

describe("push channel", () => {
  const snapshot = (jobId: string, timeMs: number): SessionEvent => ({
    type: "run.snapshot",
    jobId,
    epoch: 0,
    snapshot: {
      timeMs,
      horizonMs: 10,
      warmupMs: 0,
      eventCount: 0,
      finished: false,
      objects: {},
      entities: [],
    },
  });

  it("coalesces snapshots per job to the latest and bounds the buffer", async () => {
    const sent: string[] = [];
    const target = { bufferedAmount: 0, send: (d: string) => sent.push(d) };
    const channel = new PushChannel(target, { hz: 30, maxBufferedBytes: 100 });
    for (let t = 0; t < 50; t++) channel.push(snapshot("job_1", t));
    channel.push(snapshot("job_2", 1));
    channel.flush();
    expect(sent.map((s) => JSON.parse(s).event.snapshot.timeMs)).toEqual([49, 1]);
    target.bufferedAmount = 1000;
    channel.push(snapshot("job_1", 99));
    channel.flush();
    expect(sent).toHaveLength(2);
    channel.close();
  });

  it("follows each flushed snapshot with the history since the last chunk sent", async () => {
    const s = createSession();
    await s.dispatch("sample.open", { name: "production-line" }, { kind: "gui" });
    const started = await s.dispatch("simulation.start", { mode: "interactive" }, { kind: "gui" });
    if (!started.ok) throw new Error("start failed");
    const { jobId } = started.output as { jobId: string };
    const frames: ServerFrame[] = [];
    const target = {
      bufferedAmount: 0,
      send: (d: string) => frames.push(JSON.parse(d) as ServerFrame),
    };
    const asked: number[] = [];
    const channel = new PushChannel(target, {
      hz: 30,
      maxBufferedBytes: 1e9,
      history: (id, fromMs) => {
        asked.push(fromMs);
        return s.playbackHistory(id, { fromMs });
      },
    });
    const off = s.events.on((e) => channel.push(e));
    const advance = async (toMs: number) => {
      await s.dispatch("simulation.advance", { jobId, toMs }, { kind: "gui" });
      channel.flush();
    };
    await advance(3_600_000);
    await advance(7_200_000);
    target.bufferedAmount = 2e9;
    await advance(9_000_000);
    target.bufferedAmount = 0;
    await advance(10_800_000);
    off();
    channel.close();
    const chunks = frames.flatMap((f) =>
      f.type === "event" && f.event.type === "run.history" ? [f.event] : [],
    );
    expect(chunks).toHaveLength(3);
    // Each chunk continues where the last one sent ended; a dropped flush moves nothing.
    expect(asked).toEqual([0, 3_600_000, 7_200_000]);
    const last = chunks.at(-1) as unknown as { history: { toMs: number } };
    expect(last.history.toMs).toBe(10_800_000);
  });
});
