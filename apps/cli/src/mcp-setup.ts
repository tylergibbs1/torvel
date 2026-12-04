import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { TorvelError } from "@torvel/contracts";
import { EXIT, EXIT_CODE_FOR } from "./exit-codes.ts";
import { LEGACY_SERVER_NAME } from "./legacy-name.ts";

/**
 * `torvel mcp setup <client>`: writes the Torvel MCP server into an agent client's config,
 * merging with what is there. Running it again replaces only the `torvel` entry.
 */

export const MCP_CLIENTS = ["claude-code", "claude-desktop", "cursor", "codex"] as const;
export type McpClient = (typeof MCP_CLIENTS)[number];

/** The name the server is registered under in every client. */
export const SERVER_NAME = "torvel";

export const SETUP_USAGE = `torvel mcp setup <${MCP_CLIENTS.join("|")}> [options]
  Writes the Torvel MCP server into the client's config (other servers are left alone).
    --allow <scopes>   local session: grant write,run,export (read-only by default)
    --root <dir>       local session: folder the agent may read/write (repeatable)
    --connect <url>    drive the open app's server instead of a local session
    --token <token>    agent token for --connect (stored in the client's config)
    --command <path>   program the client starts (default: this torvel)`;

export interface ServerEntry {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export interface SetupEnv {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** How to start this CLI: the program and the arguments before `mcp`. */
  readonly self: { readonly command: string; readonly args: readonly string[] };
}

const isClient = (s: string | undefined): s is McpClient =>
  (MCP_CLIENTS as readonly (string | undefined)[]).includes(s);

/** Where each client keeps its user-level MCP servers. */
export function configPath(client: McpClient, e: SetupEnv): string {
  switch (client) {
    case "claude-code":
      return join(e.home, ".claude.json");
    case "cursor":
      return join(e.home, ".cursor", "mcp.json");
    case "codex":
      return join(e.env.CODEX_HOME ?? join(e.home, ".codex"), "config.toml");
    case "claude-desktop":
      return e.platform === "darwin"
        ? join(e.home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
        : e.platform === "win32"
          ? join(
              e.env.APPDATA ?? join(e.home, "AppData", "Roaming"),
              "Claude",
              "claude_desktop_config.json",
            )
          : join(
              e.env.XDG_CONFIG_HOME ?? join(e.home, ".config"),
              "Claude",
              "claude_desktop_config.json",
            );
  }
}

/** Parses `setup` arguments into the entry to write; every mistake is a usage error. */
export function parseSetup(
  argv: readonly string[],
  e: SetupEnv,
): { client: McpClient; entry: ServerEntry } {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      allow: { type: "string" },
      root: { type: "string", multiple: true, default: [] },
      connect: { type: "string" },
      token: { type: "string" },
      command: { type: "string" },
    },
  });
  const [client, ...extra] = positionals;
  if (!isClient(client) || extra.length > 0) {
    throw new TorvelError(
      "invalid_input",
      `torvel mcp setup needs one client: ${MCP_CLIENTS.join(", ")}`,
    );
  }
  const args = [...(values.command ? [] : e.self.args), "mcp"];
  const env: Record<string, string> = {};
  if (values.connect) {
    if (values.allow !== undefined || values.root.length > 0) {
      throw new TorvelError(
        "invalid_input",
        "--allow and --root apply to a local session; with --connect the agent token decides the scopes",
      );
    }
    const url = URL.canParse(values.connect) ? new URL(values.connect) : null;
    if (url === null || !["http:", "https:"].includes(url.protocol)) {
      throw new TorvelError(
        "invalid_input",
        `--connect needs an http(s) URL, got ${values.connect}`,
      );
    }
    args.push("--connect", url.origin);
    if (values.token) env.TORVEL_TOKEN = values.token;
  } else {
    if (values.token) throw new TorvelError("invalid_input", "--token only applies with --connect");
    if (values.allow) args.push("--allow", values.allow);
    for (const root of values.root) args.push("--root", resolve(root));
  }
  return { client, entry: { command: values.command ?? e.self.command, args, env } };
}

const jsonEntry = (entry: ServerEntry) => ({
  command: entry.command,
  args: [...entry.args],
  ...(Object.keys(entry.env).length > 0 ? { env: { ...entry.env } } : {}),
});

/** Sets `mcpServers.torvel` in a JSON config, keeping everything else. */
export function mergeJsonConfig(text: string | null, entry: ServerEntry, file: string): string {
  let parsed: unknown = {};
  if (text !== null && text.trim() !== "") {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new TorvelError("malformed_file", `${file} is not valid JSON; fix or move it first`);
    }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new TorvelError("malformed_file", `${file} is not a JSON object; fix or move it first`);
  }
  const config = parsed as Record<string, unknown>;
  const servers = config.mcpServers ?? {};
  if (typeof servers !== "object" || servers === null || Array.isArray(servers)) {
    throw new TorvelError("malformed_file", `${file}: "mcpServers" is not an object`);
  }
  const { [LEGACY_SERVER_NAME]: _legacy, ...others } = servers as Record<string, unknown>;
  const merged = { ...config, mcpServers: { ...others, [SERVER_NAME]: jsonEntry(entry) } };
  return `${JSON.stringify(merged, null, 2)}\n`;
}

const tomlString = (s: string) => JSON.stringify(s);
const SECTION = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/;
const ours = (header: string) => {
  const name = header.replace(/\s+/g, "");
  return [SERVER_NAME, LEGACY_SERVER_NAME].some(
    (n) => name === `mcp_servers.${n}` || name.startsWith(`mcp_servers.${n}.`),
  );
};

/**
 * Replaces the `[mcp_servers.torvel]` table (and its sub-tables) in a Codex TOML config and
 * keeps every other line as written, comments included.
 */
export function mergeCodexToml(text: string | null, entry: ServerEntry): string {
  const kept: string[] = [];
  let skipping = false;
  for (const line of (text ?? "").split("\n")) {
    const header = SECTION.exec(line);
    if (header?.[1] !== undefined) skipping = ours(header[1]);
    if (!skipping) kept.push(line);
  }
  while (kept.length > 0 && kept.at(-1)?.trim() === "") kept.pop();
  const table = [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map(tomlString).join(", ")}]`,
  ];
  const env = Object.entries(entry.env);
  if (env.length > 0) {
    table.push("", `[mcp_servers.${SERVER_NAME}.env]`);
    for (const [k, v] of env) table.push(`${k} = ${tomlString(v)}`);
  }
  return `${[...kept, ...(kept.length > 0 ? [""] : []), ...table].join("\n")}\n`;
}

async function readOrNull(file: string): Promise<string | null> {
  return readFile(file, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
}

/** Writes the entry into the client's config and returns the file it wrote. */
export async function setupClient(
  client: McpClient,
  entry: ServerEntry,
  e: SetupEnv,
): Promise<string> {
  const file = configPath(client, e);
  const before = await readOrNull(file);
  const after =
    client === "codex" ? mergeCodexToml(before, entry) : mergeJsonConfig(before, entry, file);
  await mkdir(dirname(file), { recursive: true });
  // A new file may hold an agent token, so only its owner can read it; existing files keep theirs.
  const mode = before === null ? 0o600 : (await stat(file)).mode & 0o777;
  await writeFile(file, after, { mode });
  return file;
}

/** This CLI as a client should start it: node with the entry script, or a packaged binary. */
function currentSelf(): SetupEnv["self"] {
  const script = process.argv[1];
  return script
    ? { command: process.execPath, args: [resolve(script)] }
    : { command: "torvel", args: [] };
}

/** Runs `torvel mcp setup ...` and returns the exit code. */
export async function runMcpSetup(
  argv: readonly string[],
  io: { readonly out: (text: string) => void; readonly err: (text: string) => void },
): Promise<number> {
  const e: SetupEnv = {
    home: homedir(),
    platform: process.platform,
    env: process.env,
    self: currentSelf(),
  };
  let parsed: ReturnType<typeof parseSetup>;
  try {
    parsed = parseSetup(argv, e);
  } catch (err) {
    io.err(`${err instanceof Error ? err.message : String(err)}\n\n${SETUP_USAGE}`);
    return EXIT.usage;
  }
  try {
    const file = await setupClient(parsed.client, parsed.entry, e);
    io.out(`Added the "${SERVER_NAME}" MCP server to ${file}. Restart ${parsed.client} to use it.`);
    return EXIT.ok;
  } catch (err) {
    const info =
      err instanceof TorvelError
        ? err.toInfo()
        : { code: "io_error" as const, message: err instanceof Error ? err.message : String(err) };
    io.err(`error (${info.code}): ${info.message}`);
    return EXIT_CODE_FOR[info.code];
  }
}
