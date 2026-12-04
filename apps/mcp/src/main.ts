import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  checkRoot,
  createSession,
  endProcess,
  type PermissionPolicy,
  parseScopeList,
  policy,
  RecentProjects,
  RecoveryStore,
} from "@torvel/commands";
import { type CommandBackend, fetchIdentity, localBackend, remoteBackend } from "./backend.ts";
import type { Toolset } from "./instructions.ts";
import { createMcpServer } from "./server.ts";

export const MCP_USAGE = `torvel mcp [options]   (MCP over stdio)
  Local session (default):
    --allow <scopes>   grant write,run,export (read-only by default)
    --project <dir>    open a project at start
    --root <dir>       a folder the agent may read and write, hidden files included
                       (repeatable). Without it the agent reaches only the open
                       project's folder (not .env, .git or node_modules) and a
                       private scratch folder. /, drive roots and your home folder
                       are refused; a missing folder is skipped with a warning
    --require-root     fail instead of skipping a missing --root folder
  Drive a running Torvel server (the open GUI):
    --connect <url>    server URL
    --token <token>    agent token from agent.create_token (or env TORVEL_TOKEN);
                       the token alone decides the agent's name and scopes
  Either:
    --all-tools        list every command as a tool (or env TORVEL_MCP_ALL_TOOLS=1);
                       by default a few core tools plus find_commands and
                       call_command are listed, and every tool answers by name
    torvel mcp setup <client> writes this server into an MCP client's config`;

export type McpConfig =
  | {
      readonly kind: "local";
      readonly policy: PermissionPolicy;
      readonly project: string | null;
      /** Folders the user named; checked and existing. */
      readonly roots: readonly string[];
      readonly toolset: Toolset;
    }
  | {
      readonly kind: "remote";
      readonly url: string;
      readonly token: string;
      readonly toolset: Toolset;
    };

/**
 * Parses and checks `torvel mcp` arguments, so a bad root fails at start-up
 * with a message, not on the agent's first file call. `warn` receives
 * non-fatal notes (a skipped missing root).
 */
export function mcpConfig(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  warn: (line: string) => void,
): McpConfig | "help" {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      allow: { type: "string", default: "" },
      project: { type: "string" },
      root: { type: "string", multiple: true, default: [] },
      "require-root": { type: "boolean", default: false },
      "all-tools": { type: "boolean", default: false },
      connect: { type: "string" },
      token: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) return "help";
  const toolset: Toolset = values["all-tools"] || env.TORVEL_MCP_ALL_TOOLS === "1" ? "all" : "core";
  if (values.connect) {
    if (values.allow !== "" || values.project || values.root.length > 0) {
      throw new Error(
        "--allow, --project and --root apply to a local session; with --connect the agent token decides the scopes",
      );
    }
    const token = values.token ?? env.TORVEL_TOKEN;
    if (!token) throw new Error("--connect needs --token or TORVEL_TOKEN");
    return { kind: "remote", url: values.connect, token, toolset };
  }
  const roots: string[] = [];
  for (const root of values.root) {
    const problem = checkRoot(root);
    if (problem === null) roots.push(root);
    else if (/does not exist/.test(problem) && !values["require-root"]) {
      warn(`torvel mcp: skipping --root ${root}: ${problem}`);
    } else {
      throw new Error(`--root ${root}: ${problem}`);
    }
  }
  return {
    kind: "local",
    policy: policy(parseScopeList(values.allow)),
    project: values.project ?? null,
    roots,
    toolset,
  };
}

export async function runMcp(argv: readonly string[]): Promise<void> {
  const config = mcpConfig(argv, process.env, (line) => process.stderr.write(`${line}\n`));
  if (config === "help") {
    process.stderr.write(`${MCP_USAGE}\n`);
    return;
  }
  let backend: CommandBackend;
  if (config.kind === "remote") {
    backend = remoteBackend(config.url, config.token);
    // Fail at start-up, not on the first tool call, if the token is wrong or not an agent's.
    await fetchIdentity(backend.forClient(undefined));
  } else {
    const { createThreadExecutor } = await import("@torvel/experiments/thread-executor");
    const session = createSession({
      agentPolicy: config.policy,
      fileRoots: config.roots,
      // A private folder for exports and scratch files, never the folder the server started in.
      implicitRoots: [mkdtempSync(join(tmpdir(), "torvel-mcp-"))],
      executor: createThreadExecutor(),
      recovery: { store: RecoveryStore.atDefaultLocation(), autosaveDelayMs: 2000 },
      recent: RecentProjects.atDefaultLocation(),
    });
    if (config.project) {
      // Opening the start-up project is the user's choice, so it runs as the CLI actor.
      const opened = await session.dispatch(
        "project.open",
        { path: config.project },
        { kind: "cli" },
      );
      if (!opened.ok) throw new Error(`Could not open ${config.project}: ${opened.error.message}`);
    }
    backend = localBackend(session);
  }
  const server = await createMcpServer({ backend, toolset: config.toolset });
  await server.connect(new StdioServerTransport());
  const shutdown = async () => {
    await server.close();
    await backend.close();
    endProcess(0);
  };
  process.stdin.once("end", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runMcp(process.argv.slice(2)).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    endProcess(1);
  });
}
