import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSession } from "@torvel/commands";
import { type RunningServer, startServer } from "@torvel/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXIT, runCli } from "../src/index.ts";

/** This checkout's CLI entry: what `torvel mcp setup` should point every client at. */
const BIN = fileURLToPath(new URL("../bin/torvel.js", import.meta.url));

interface Check {
  readonly id: string;
  readonly status: "ok" | "warn" | "fail";
  readonly summary: string;
  readonly fix: string | null;
}

let home: string;
let server: RunningServer | null = null;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "torvel-doctor-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CODEX_HOME", undefined);
  vi.stubEnv("APPDATA", undefined);
  vi.stubEnv("XDG_CONFIG_HOME", undefined);
  vi.stubEnv("TORVEL_URL", undefined);
  vi.stubEnv("TORVEL_TOKEN", undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await server?.close();
  server = null;
});

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    terminal: false,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

async function doctor(...argv: string[]) {
  const r = await cli("doctor", "--json", ...argv);
  const report = JSON.parse(r.out) as { ok: boolean; checks: Check[] };
  const check = (id: string) => {
    const c = report.checks.find((x) => x.id === id);
    if (!c) throw new Error(`no check ${id}: ${r.out}`);
    return c;
  };
  return { ...r, report, check };
}

/** A running server with an agent token, as the app would have. */
async function appWithAgent() {
  const session = createSession();
  server = await startServer({ session });
  const made = await session.dispatch(
    "agent.create_token",
    { name: "claude", scopes: ["write"], requireApproval: [] },
    { kind: "gui" },
  );
  if (!made.ok) throw new Error(made.error.message);
  return { session, server, token: (made.output as { token: string }).token };
}

describe("torvel doctor", () => {
  it("checks every part, each with a status and a one-line fix when not ok", async () => {
    const r = await doctor();
    expect(r.code).toBe(EXIT.ok);
    expect(r.report.checks.map((c) => c.id)).toEqual([
      "node",
      "cli",
      "server",
      "token",
      "client.claude-code",
      "client.claude-desktop",
      "client.cursor",
      "client.codex",
      "project",
      "mesh-pack",
      "ports",
    ]);
    expect(r.check("node").status).toBe("ok");
    expect(r.check("project").status).toBe("ok");
    expect(r.check("mesh-pack").status).toBe("ok");
    for (const c of r.report.checks) {
      expect(c.summary, c.id).not.toContain("\n");
      if (c.status === "ok") expect(c.fix, c.id).toBeNull();
      else expect(c.fix, c.id).toMatch(/\S/);
    }
    // No client set up yet: a warning that names the setup command, not a failure.
    expect(r.check("client.cursor")).toMatchObject({ status: "warn" });
    expect(r.check("client.cursor").fix).toContain("torvel mcp setup cursor");
  });

  it("fails a client config that starts some other program, and exits non-zero", async () => {
    await mkdir(join(home, ".cursor"));
    await writeFile(
      join(home, ".cursor", "mcp.json"),
      JSON.stringify({
        mcpServers: { torvel: { command: "node", args: ["/old/torvel.js", "mcp"] } },
      }),
    );
    const r = await doctor();
    expect(r.check("client.cursor").status).toBe("fail");
    expect(r.check("client.cursor").summary).toContain("/old/torvel.js");
    expect(r.check("client.cursor").fix).toContain("torvel mcp setup cursor");
    expect(r.report.ok).toBe(false);
    expect(r.code).not.toBe(EXIT.ok);
  });

  it("follows a connected config to the server: reachable, same version, token valid, never printed", async () => {
    const app = await appWithAgent();
    const setup = await cli(
      "mcp",
      "setup",
      "claude-code",
      "--command",
      BIN,
      "--connect",
      app.server.url,
      "--token",
      app.token,
    );
    expect(setup.code).toBe(EXIT.ok);
    const r = await doctor();
    expect(r.check("client.claude-code").status).toBe("ok");
    expect(r.check("server")).toMatchObject({ status: "ok" });
    expect(r.check("server").summary).toContain(app.server.url);
    expect(r.check("token")).toMatchObject({ status: "ok" });
    expect(r.check("token").summary).toContain("mcp:claude");
    expect(r.out).not.toContain(app.token);

    await app.session.dispatch("agent.revoke_token", { name: "claude" }, { kind: "gui" });
    const revoked = await doctor();
    expect(revoked.check("token").status).toBe("fail");
    expect(revoked.out).not.toContain(app.token);
    expect(revoked.code).not.toBe(EXIT.ok);
  });

  it("tells a server that is gone from a port another program holds", async () => {
    const sockets = new Set<Socket>();
    const other = createServer((s) => {
      sockets.add(s);
      s.end("HTTP/1.1 418 No\r\nContent-Length: 0\r\n\r\n");
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const port = (other.address() as { port: number }).port;
    try {
      vi.stubEnv("TORVEL_URL", `http://127.0.0.1:${port}`);
      const r = await doctor();
      expect(r.check("server").status).toBe("fail");
      expect(r.check("ports").status).toBe("fail");
      expect(r.check("ports").summary).toContain(String(port));
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => other.close(resolve));
    }
  });

  it("is a registry command too, so agents can run it", async () => {
    const r = await cli("system.doctor", "--json");
    expect(r.code === EXIT.ok || r.code === EXIT.validation).toBe(true);
    expect(JSON.parse(r.out).checks.length).toBeGreaterThan(5);
  });

  it("prints one line per check for a person, with the fix under it", async () => {
    const out: string[] = [];
    await runCli(["doctor"], { out: (t) => out.push(t), err: () => {}, terminal: true });
    const text = out.join("\n");
    expect(text).toMatch(/^ok\s+node\s+/m);
    expect(text).toMatch(/^warn\s+client\.cursor\s+.*\n\s+fix: torvel mcp setup cursor/m);
  });
});
