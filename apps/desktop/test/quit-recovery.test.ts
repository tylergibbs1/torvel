import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RecoveryStore } from "@torvel/commands";
import { afterEach, describe, expect, it } from "vitest";
import { type ServerProcess, spawnServer } from "../src/server-process.ts";

const serverMain = fileURLToPath(new URL("../../server/src/main.ts", import.meta.url));

let data: string | null = null;
afterEach(async () => {
  if (data !== null) await rm(data, { recursive: true, force: true });
  data = null;
});

type Reply = { ok: boolean; output: { revision: number } };
const call = async (server: ServerProcess, command: string, input: unknown) => {
  const res = await fetch(`${server.url}/rpc`, {
    method: "POST",
    headers: { authorization: `Bearer ${server.token}` },
    body: JSON.stringify({ id: command, command, input }),
  });
  const reply = (await res.json()) as Reply;
  expect(reply.ok, command).toBe(true);
  return reply.output;
};

describe("quitting the app", () => {
  // The desktop quits by stopping apps/server (SIGTERM). An edit made just before is still
  // waiting out the autosave's 2 s quiet period; a grace shorter than that means only the
  // server's shutdown, not the autosave timer, can have written the copy.
  it("writes the recovery copy of edits made just before, complete and loadable", async () => {
    data = await mkdtemp(join(tmpdir(), "torvel-quit-"));
    const server = await spawnServer({
      command: process.execPath,
      args: [serverMain, "--root", data],
      env: { ...process.env, TORVEL_DATA_DIR: data },
      log: () => {},
    });
    const dir = join(data, "line");
    await call(server, "sample.open", { name: "warehouse" });
    const saved = await call(server, "project.save", { path: dir });
    await call(server, "model.apply", {
      expectedRevision: saved.revision,
      ops: [{ op: "set_parameter", objectId: "q_dock", path: ["name"], value: "Dock" }],
    });
    await server.stop(1000);
    expect(await server.exited).toBe(0);
    const recovery = await new RecoveryStore(join(data, "recovery")).read(dir);
    expect(recovery?.project.model.objects.find((o) => o.id === "q_dock")).toMatchObject({
      name: "Dock",
    });
  });
});
