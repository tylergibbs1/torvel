import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXIT, runCli } from "../src/index.ts";
import { LEGACY_SERVER_NAME as OLD } from "../src/legacy-name.ts";
import {
  configPath,
  MCP_CLIENTS,
  mergeCodexToml,
  mergeJsonConfig,
  type SetupEnv,
} from "../src/mcp-setup.ts";

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "torvel-setup-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CODEX_HOME", undefined);
  vi.stubEnv("APPDATA", undefined);
  vi.stubEnv("XDG_CONFIG_HOME", undefined);
});
afterEach(() => vi.unstubAllEnvs());

async function setup(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(["mcp", "setup", ...argv], {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    terminal: false,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const env = (): SetupEnv => ({
  home,
  platform: process.platform,
  env: {},
  self: { command: "node", args: ["torvel.js"] },
});

describe("torvel mcp setup", () => {
  it("merges into a JSON client config, leaves other servers alone and is idempotent", async () => {
    const file = configPath("cursor", env());
    await mkdir(join(home, ".cursor"), { recursive: true });
    const other = { command: "other-server", args: ["--x"] };
    await writeFile(file, JSON.stringify({ mcpServers: { other }, theme: "dark" }));

    const first = await setup("cursor", "--allow", "write,run", "--root", home);
    expect(first.code).toBe(EXIT.ok);
    const once = await readFile(file, "utf8");
    expect((await setup("cursor", "--allow", "write,run", "--root", home)).code).toBe(EXIT.ok);
    expect(await readFile(file, "utf8")).toBe(once);

    const config = JSON.parse(once);
    expect(config.theme).toBe("dark");
    expect(config.mcpServers.other).toEqual(other);
    expect(config.mcpServers.torvel.args.slice(-5)).toEqual([
      "mcp",
      "--allow",
      "write,run",
      "--root",
      home,
    ]);
  });

  it("writes a connected server with its token, readable only by the owner", async () => {
    const r = await setup("claude-code", "--connect", "http://127.0.0.1:4321/", "--token", "tok");
    expect(r.code).toBe(EXIT.ok);
    const file = join(home, ".claude.json");
    const entry = JSON.parse(await readFile(file, "utf8")).mcpServers.torvel;
    expect(entry.args.slice(-3)).toEqual(["mcp", "--connect", "http://127.0.0.1:4321"]);
    expect(entry.env).toEqual({ TORVEL_TOKEN: "tok" });
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it("replaces only its own table in Codex's TOML", async () => {
    const file = join(home, ".codex", "config.toml");
    await mkdir(join(home, ".codex"));
    await writeFile(
      file,
      [
        'model = "x" # keep me',
        "",
        "[mcp_servers.other]",
        'command = "other"',
        "",
        "[mcp_servers.torvel]",
        'command = "stale"',
        "",
        "[mcp_servers.torvel.env]",
        'TORVEL_TOKEN = "old"',
        "",
        "[profiles.fast]",
        'model = "y"',
      ].join("\n"),
    );
    expect((await setup("codex", "--command", "torvel")).code).toBe(EXIT.ok);
    const once = await readFile(file, "utf8");
    expect((await setup("codex", "--command", "torvel")).code).toBe(EXIT.ok);
    expect(await readFile(file, "utf8")).toBe(once);
    expect(once).toContain('model = "x" # keep me');
    expect(once).toContain('[mcp_servers.other]\ncommand = "other"');
    expect(once).toContain('[profiles.fast]\nmodel = "y"');
    expect(once).not.toContain("stale");
    expect(once).not.toContain("old");
    expect(once).toContain('[mcp_servers.torvel]\ncommand = "torvel"\nargs = ["mcp"]');
  });

  it("puts Claude Desktop's config where the desktop app reads it", () => {
    const e = { ...env(), platform: "darwin" as const };
    expect(configPath("claude-desktop", e)).toBe(
      join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
    );
  });

  it.each([
    [[]],
    [["vim"]],
    [["cursor", "--connect", "ftp://x"]],
    [["cursor", "--connect", "http://x", "--root", "/tmp"]],
    [["cursor", "--token", "t"]],
  ])("refuses %j as a usage error without writing", async (argv) => {
    const r = await setup(...argv);
    expect(r.code).toBe(EXIT.usage);
    await expect(stat(join(home, ".cursor"))).rejects.toThrow();
  });

  it("refuses to overwrite a config that is not JSON", async () => {
    await mkdir(join(home, ".cursor"));
    await writeFile(join(home, ".cursor", "mcp.json"), "{ not json");
    expect((await setup("cursor")).code).not.toBe(EXIT.ok);
    expect(await readFile(join(home, ".cursor", "mcp.json"), "utf8")).toBe("{ not json");
  });

  it("writes Codex TOML from scratch", () => {
    expect(mergeCodexToml(null, { command: "u", args: ["mcp"], env: {} })).toBe(
      '[mcp_servers.torvel]\ncommand = "u"\nargs = ["mcp"]\n',
    );
  });
});

describe("a config written before the rename to Torvel", () => {
  const entry = { command: "node", args: ["torvel.js", "mcp"], env: {} };

  it("loses its old server entry in JSON, so the agent sees one server, not two", () => {
    const before = JSON.stringify({
      mcpServers: { [OLD]: { command: "old" }, other: { command: "x" } },
    });
    const servers = JSON.parse(mergeJsonConfig(before, entry, "c.json")).mcpServers;
    expect(Object.keys(servers).sort()).toEqual(["other", "torvel"]);
  });

  it("loses its old tables in Codex TOML", () => {
    const before = `[mcp_servers.${OLD}]\ncommand = "old"\n\n[mcp_servers.${OLD}.env]\nA = "1"\n\n[other]\nx = 1\n`;
    const after = mergeCodexToml(before, entry);
    expect(after).not.toContain(OLD);
    expect(after).toContain("[other]");
    expect(after).toContain("[mcp_servers.torvel]");
  });
});

describe("clients the app offers", () => {
  it("are exactly the clients setup knows", async () => {
    // A path the compiler does not follow: the web app is not part of the CLI's project.
    const web = new URL("../../web/src/data/agent-clients.ts", import.meta.url).href;
    const { AGENT_CLIENTS } = (await import(web)) as { AGENT_CLIENTS: readonly string[] };
    expect(AGENT_CLIENTS).toEqual(MCP_CLIENTS);
  });
});
