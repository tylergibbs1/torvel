import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createSession, parseScopeList, policy, RecoveryStore } from "@unbuilt/commands";
import { type CommandBackend, fetchIdentity, localBackend, remoteBackend } from "./backend.ts";
import { createMcpServer } from "./server.ts";

export const MCP_USAGE = `unbuilt mcp [options]   (MCP over stdio)
  Local session (default):
    --allow <scopes>   grant write,run,export (read-only by default)
    --project <dir>    open a project at start
    --root <dir>       folder the agent may read/write (repeatable; default: cwd)
  Drive a running Unbuilt server (the open GUI):
    --connect <url>    server URL
    --token <token>    agent token from agent.create_token (or env UNBUILT_TOKEN);
                       the token alone decides the agent's name and scopes`;

export async function runMcp(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      allow: { type: "string", default: "" },
      project: { type: "string" },
      root: { type: "string", multiple: true, default: [] },
      connect: { type: "string" },
      token: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stderr.write(`${MCP_USAGE}\n`);
    return;
  }
  let backend: CommandBackend;
  if (values.connect) {
    if (values.allow !== "" || values.project || values.root.length > 0) {
      throw new Error(
        "--allow, --project and --root apply to a local session; with --connect the agent token decides the scopes",
      );
    }
    const token = values.token ?? process.env.UNBUILT_TOKEN;
    if (!token) throw new Error("--connect needs --token or UNBUILT_TOKEN");
    backend = remoteBackend(values.connect, token);
    // Fail at start-up, not on the first tool call, if the token is wrong or not an agent's.
    await fetchIdentity(backend.forClient(undefined));
  } else {
    const { createThreadExecutor } = await import("@unbuilt/experiments/thread-executor");
    const session = createSession({
      agentPolicy: policy(parseScopeList(values.allow)),
      fileRoots: values.root.length > 0 ? values.root : [process.cwd()],
      executor: createThreadExecutor(),
      recovery: { store: RecoveryStore.atDefaultLocation(), autosaveDelayMs: 2000 },
    });
    if (values.project) {
      // Opening the start-up project is the user's choice, so it runs as the CLI actor.
      const opened = await session.dispatch(
        "project.open",
        { path: values.project },
        { kind: "cli" },
      );
      if (!opened.ok) throw new Error(`Could not open ${values.project}: ${opened.error.message}`);
    }
    backend = localBackend(session);
  }
  const server = await createMcpServer({ backend });
  await server.connect(new StdioServerTransport());
  const shutdown = async () => {
    await server.close();
    await backend.close();
    process.exit(0);
  };
  process.stdin.once("end", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runMcp(process.argv.slice(2)).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
