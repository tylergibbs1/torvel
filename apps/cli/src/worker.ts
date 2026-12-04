import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { buildCommit } from "@torvel/commands/build-info";
import type { ReplicationExecutor } from "@torvel/experiments";
import { newWorkerKey, parseWorkerKey, startWorkerServer } from "@torvel/experiments/remote";
import { createThreadExecutor } from "@torvel/experiments/thread-executor";
import type { Io } from "./cli.ts";
import { EXIT } from "./exit-codes.ts";

export const WORKER_USAGE = `torvel worker key <file>          write a new worker key (owner-only, never overwrites)
torvel worker --key-file <file> [--host 127.0.0.1] [--port 7341] [--threads n]
  Runs replications for coordinators holding the same key (workers.connect). It accepts
  only model documents and run settings, never code. Requests and replies are signed but
  not encrypted: keep the default 127.0.0.1 and reach it over an SSH tunnel.
  Prints {"listening": url, "concurrency": n} on stdout when ready.`;

export interface WorkerOptions {
  /** Default: a thread pool of --threads workers (default min(cores - 1, 8)). */
  readonly executor?: (threads: number | undefined) => ReplicationExecutor;
  /** Resolves when the worker should stop. Default: SIGINT or SIGTERM. */
  readonly until?: Promise<void>;
}

const signalled = () =>
  new Promise<void>((resolve) => {
    process.once("SIGINT", () => resolve());
    process.once("SIGTERM", () => resolve());
  });

/** `torvel worker ...`: serves replications until stopped. Returns the exit code. */
export async function runWorker(
  argv: readonly string[],
  io: Io,
  options: WorkerOptions = {},
): Promise<number> {
  if (argv.includes("--help")) {
    io.out(WORKER_USAGE);
    return EXIT.ok;
  }
  if (argv[0] === "key") {
    const file = argv[1];
    if (file === undefined || argv.length > 2) {
      io.err(WORKER_USAGE);
      return EXIT.usage;
    }
    try {
      await writeFile(file, newWorkerKey(), { mode: 0o600, flag: "wx" });
    } catch (err) {
      io.err(`Cannot write ${file}: ${err instanceof Error ? err.message : String(err)}`);
      return EXIT.internal;
    }
    io.out(JSON.stringify({ keyFile: file }));
    return EXIT.ok;
  }
  let values: { "key-file"?: string; host?: string; port?: string; threads?: string };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        "key-file": { type: "string" },
        host: { type: "string" },
        port: { type: "string" },
        threads: { type: "string" },
      },
    }));
  } catch (err) {
    io.err(`${err instanceof Error ? err.message : String(err)}\n${WORKER_USAGE}`);
    return EXIT.usage;
  }
  const port = Number(values.port ?? "7341");
  const threads = values.threads === undefined ? undefined : Number(values.threads);
  if (
    values["key-file"] === undefined ||
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65_535 ||
    (threads !== undefined && (!Number.isInteger(threads) || threads < 1))
  ) {
    io.err(WORKER_USAGE);
    return EXIT.usage;
  }
  const key = parseWorkerKey(await readFile(values["key-file"], "utf8").catch(() => ""));
  if (key === null) {
    io.err(`${values["key-file"]} is not a worker key; make one with torvel worker key <file>.`);
    return EXIT.usage;
  }
  const executor =
    options.executor?.(threads) ??
    createThreadExecutor(threads === undefined ? {} : { size: threads });
  const server = await startWorkerServer({
    key,
    executor,
    build: buildCommit(),
    host: values.host ?? "127.0.0.1",
    port,
  });
  io.out(JSON.stringify({ listening: server.url, concurrency: executor.concurrency }));
  await (options.until ?? signalled());
  await server.close();
  await executor.close();
  return EXIT.ok;
}
