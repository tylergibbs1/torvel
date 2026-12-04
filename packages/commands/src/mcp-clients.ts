import { join } from "node:path";
import { z } from "zod";

/**
 * Agent clients `torvel mcp setup` writes and `torvel doctor` reads: where each keeps its
 * MCP servers and how to read back the `torvel` entry.
 */

export const MCP_CLIENTS = ["claude-code", "claude-desktop", "cursor", "codex"] as const;
export type McpClient = (typeof MCP_CLIENTS)[number];

/** The name the server is registered under in every client. */
export const SERVER_NAME = "torvel";

export interface ClientEnv {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Where each client keeps its user-level MCP servers. */
export function configPath(client: McpClient, e: ClientEnv): string {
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

export const ServerEntry = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
});
export type ServerEntry = z.infer<typeof ServerEntry>;

/** What a client config says about Torvel. */
export type ConfiguredEntry =
  | { readonly kind: "entry"; readonly entry: ServerEntry }
  | { readonly kind: "absent" }
  | { readonly kind: "malformed"; readonly reason: string };

const JsonConfig = z.object({ mcpServers: z.record(z.string(), z.unknown()).optional() });

function fromJson(text: string): ConfiguredEntry {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: "malformed", reason: "not valid JSON" };
  }
  const config = JsonConfig.safeParse(raw);
  if (!config.success) return { kind: "malformed", reason: '"mcpServers" is not an object' };
  const ours = config.data.mcpServers?.[SERVER_NAME];
  if (ours === undefined) return { kind: "absent" };
  const entry = ServerEntry.safeParse(ours);
  return entry.success
    ? { kind: "entry", entry: entry.data }
    : { kind: "malformed", reason: `"${SERVER_NAME}" has no command` };
}

const SECTION = /^\s*\[\s*([^\]]+?)\s*\]\s*(#.*)?$/;
const ASSIGN = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.+?)\s*$/;

/** The `[mcp_servers.torvel]` table of a Codex config, in the subset of TOML setup writes. */
function fromToml(text: string): ConfiguredEntry {
  const table: Record<string, unknown> = {};
  const env: Record<string, unknown> = {};
  let into: Record<string, unknown> | null = null;
  for (const line of text.split("\n")) {
    const header = SECTION.exec(line)?.[1]?.replace(/\s+/g, "");
    if (header !== undefined) {
      into =
        header === `mcp_servers.${SERVER_NAME}`
          ? table
          : header === `mcp_servers.${SERVER_NAME}.env`
            ? env
            : null;
      continue;
    }
    const assign = into === null ? null : ASSIGN.exec(line);
    if (into === null || !assign?.[1] || assign[2] === undefined) continue;
    try {
      into[assign[1]] = JSON.parse(assign[2]);
    } catch {
      return {
        kind: "malformed",
        reason: `cannot read ${assign[1]} in [mcp_servers.${SERVER_NAME}]`,
      };
    }
  }
  if (Object.keys(table).length === 0) return { kind: "absent" };
  const entry = ServerEntry.safeParse({ ...table, env });
  return entry.success
    ? { kind: "entry", entry: entry.data }
    : { kind: "malformed", reason: `[mcp_servers.${SERVER_NAME}] has no command` };
}

/** Reads the `torvel` entry from a client's config text (null text: no file). */
export function configuredEntry(client: McpClient, text: string | null): ConfiguredEntry {
  if (text === null || text.trim() === "") return { kind: "absent" };
  return client === "codex" ? fromToml(text) : fromJson(text);
}
