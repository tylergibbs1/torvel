import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { spawnServer } from "../src/server-process.ts";

const serverMain = fileURLToPath(new URL("../../server/src/main.ts", import.meta.url));

describe("spawnServer", () => {
  it("starts apps/server, reads its ready line and stops it cleanly", async () => {
    const lines: string[] = [];
    const server = await spawnServer({
      command: process.execPath,
      args: [serverMain],
      log: (l) => lines.push(l),
    });
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(server.token.length).toBeGreaterThanOrEqual(32);
    const health = await fetch(`${server.url}/health`);
    expect(await health.json()).toMatchObject({ ok: true });
    await server.stop();
    expect(await server.exited).toBe(0);
  });

  it("fails with the server's own message when it cannot start", async () => {
    await expect(
      spawnServer({
        command: process.execPath,
        args: [serverMain, "--keep-results", "zero"],
        log: () => {},
      }),
    ).rejects.toThrow(/keep-results/);
  });
});
