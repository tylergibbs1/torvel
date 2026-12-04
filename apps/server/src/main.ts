import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  createSession,
  endProcess,
  PresenceGate,
  parsePresenceKey,
  RecentProjects,
  RecoveryStore,
} from "@torvel/commands";
import type { ServerReady } from "@torvel/contracts";
import { createThreadExecutor } from "@torvel/experiments/thread-executor";
import { startServer } from "./server.ts";

const USAGE = `torvel-server [options]
  --project <dir>         open a project at start
  --static <dir>          serve a built web app at /
  --prod                  serve apps/web/dist
  --allow-origin <url>    extra allowed browser origin (repeatable), e.g. http://localhost:5173
  --root <dir>            folder agents may read/write (repeatable; default: cwd)
  --keep-results <n>      stored results kept in a project's runs/ folder (default 50)
  --presence-key-stdin    read a human-presence key (base64url) from the first stdin line;
                          approvals and agent tokens from the GUI then need a presence proof
                          (the desktop app passes this; never on the command line or in env)
Prints {"port":..,"token":..} on stdout when ready; that token is the GUI's (full access).
Agents get their own scoped tokens from the agent.create_token command.
Crash-recovery copies go to the app data folder (override with TORVEL_DATA_DIR).`;

function parseCount(flag: string, text: string): number {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1)
    throw new Error(`${flag} needs a positive integer, got ${text}`);
  return n;
}

async function firstStdinLine(): Promise<string> {
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    lines.close();
    return line;
  }
  throw new Error("--presence-key-stdin: stdin closed before the key arrived");
}

export async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      project: { type: "string" },
      static: { type: "string" },
      prod: { type: "boolean", default: false },
      "allow-origin": { type: "string", multiple: true, default: [] },
      "keep-results": { type: "string" },
      root: { type: "string", multiple: true, default: [] },
      "presence-key-stdin": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stderr.write(`${USAGE}\n`);
    return;
  }
  const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));
  const staticDir = values.static ?? (values.prod && existsSync(webDist) ? webDist : null);
  const presence = values["presence-key-stdin"]
    ? new PresenceGate(parsePresenceKey(await firstStdinLine()))
    : null;
  const session = createSession({
    host: "server",
    presence,
    executor: createThreadExecutor(),
    recovery: { store: RecoveryStore.atDefaultLocation(), autosaveDelayMs: 2000 },
    recent: RecentProjects.atDefaultLocation(),
    ...(values["keep-results"] === undefined
      ? {}
      : { keepResults: parseCount("--keep-results", values["keep-results"]) }),
    // Without --root, agents reach the working folder minus its hidden files and node_modules.
    ...(values.root.length > 0 ? { fileRoots: values.root } : {}),
  });
  if (values.project) {
    const opened = await session.dispatch(
      "project.open",
      { path: values.project },
      { kind: "gui" },
    );
    if (!opened.ok)
      process.stderr.write(`Could not open ${values.project}: ${opened.error.message}\n`);
  }
  const server = await startServer({ session, allowedOrigins: values["allow-origin"], staticDir });
  const ready: ServerReady = { port: server.port, token: server.token };
  process.stdout.write(`${JSON.stringify(ready)}\n`);
  const shutdown = async () => {
    await server.close();
    await session.dispose();
    endProcess(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    endProcess(1);
  });
}
