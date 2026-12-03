import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createSession, RecoveryStore } from "@unbuilt/commands";
import type { ServerReady } from "@unbuilt/contracts";
import { createThreadExecutor } from "@unbuilt/experiments/thread-executor";
import { startServer } from "./server.ts";

const USAGE = `unbuilt-server [options]
  --project <dir>         open a project at start
  --static <dir>          serve a built web app at /
  --prod                  serve apps/web/dist
  --allow-origin <url>    extra allowed browser origin (repeatable), e.g. http://localhost:5173
  --root <dir>            folder agents may read/write (repeatable; default: cwd)
  --keep-results <n>      stored results kept in a project's runs/ folder (default 50)
Prints {"port":..,"token":..} on stdout when ready; that token is the GUI's (full access).
Agents get their own scoped tokens from the agent.create_token command.
Crash-recovery copies go to the app data folder (override with UNBUILT_DATA_DIR).`;

function parseCount(flag: string, text: string): number {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1)
    throw new Error(`${flag} needs a positive integer, got ${text}`);
  return n;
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
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stderr.write(`${USAGE}\n`);
    return;
  }
  const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));
  const staticDir = values.static ?? (values.prod && existsSync(webDist) ? webDist : null);
  const session = createSession({
    executor: createThreadExecutor(),
    recovery: { store: RecoveryStore.atDefaultLocation(), autosaveDelayMs: 2000 },
    ...(values["keep-results"] === undefined
      ? {}
      : { keepResults: parseCount("--keep-results", values["keep-results"]) }),
    fileRoots: values.root.length > 0 ? values.root : [process.cwd()],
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
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
