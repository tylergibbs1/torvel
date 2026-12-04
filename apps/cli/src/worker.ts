import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { buildCommit } from "@torvel/commands/build-info";
import type { ReplicationExecutor } from "@torvel/experiments";
import {
  newTlsIdentity,
  newWorkerKey,
  parseTlsIdentity,
  parseWorkerKey,
  type ServerChannel,
  startWorkerServer,
} from "@torvel/experiments/remote";
import { createThreadExecutor } from "@torvel/experiments/thread-executor";
import type { Io } from "./cli.ts";
import { EXIT } from "./exit-codes.ts";

export const WORKER_USAGE = `torvel worker key <file>          write a new shared key (owner-only, never overwrites);
                                  the coordinator needs a copy
torvel worker identity <file>     make this worker's TLS identity if the file is missing (owner-only,
                                  stays here) and print its fingerprint for workers.connect
torvel worker --key-file <file> --identity <file> [--host 127.0.0.1] [--port 7341] [--threads n]
  Runs replications for coordinators holding the same key (workers.connect) over TLS; they pin
  the identity's fingerprint. It accepts only model documents and run settings, never code.
  --host 0.0.0.0 serves other machines.
torvel worker --key-file <file> --insecure-local [--port 7341] [--threads n]
  Plaintext, bound to 127.0.0.1 and serving this machine only (an SSH tunnel's far end).
Prints {"listening": url, "fingerprint": pin or null, "concurrency": n} on stdout when ready.`;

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
  if (argv[0] === "identity") {
    const file = argv[1];
    if (file === undefined || argv.length > 2) {
      io.err(WORKER_USAGE);
      return EXIT.usage;
    }
    try {
      await writeFile(file, newTlsIdentity(), { mode: 0o600, flag: "wx" });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
        io.err(`Cannot write ${file}: ${err instanceof Error ? err.message : String(err)}`);
        return EXIT.internal;
      }
    }
    const identity = parseTlsIdentity(await readFile(file, "utf8").catch(() => ""));
    if (identity === null) {
      io.err(`${file} is not a worker identity; remove it and run torvel worker identity again.`);
      return EXIT.usage;
    }
    io.out(JSON.stringify({ identityFile: file, fingerprint: identity.pin }));
    return EXIT.ok;
  }
  const flags = parseWorkerFlags(argv);
  if (!flags.ok) {
    io.err(flags.message);
    return EXIT.usage;
  }
  const { keyFile, listen, port, threads } = flags.value;
  const key = parseWorkerKey(await readFile(keyFile, "utf8").catch(() => ""));
  if (key === null) {
    io.err(`${keyFile} is not a worker key; make one with torvel worker key <file>.`);
    return EXIT.usage;
  }
  let channel: ServerChannel;
  if (listen.kind === "insecure-local") channel = listen;
  else {
    const identity = parseTlsIdentity(await readFile(listen.identityFile, "utf8").catch(() => ""));
    if (identity === null) {
      io.err(
        `${listen.identityFile} is not a worker identity; make one with torvel worker identity <file>.`,
      );
      return EXIT.usage;
    }
    channel = {
      kind: "tls",
      identity,
      ...(listen.host === undefined ? {} : { host: listen.host }),
    };
  }
  const executor =
    options.executor?.(threads) ??
    createThreadExecutor(threads === undefined ? {} : { size: threads });
  const server = await startWorkerServer({
    key,
    executor,
    build: buildCommit(),
    channel,
    port,
  });
  io.out(
    JSON.stringify({
      listening: server.url,
      fingerprint: server.fingerprint,
      concurrency: executor.concurrency,
    }),
  );
  await (options.until ?? signalled());
  await server.close();
  await executor.close();
  return EXIT.ok;
}

/** How `torvel worker` was asked to run, before any file is read. */
export interface WorkerFlags {
  readonly keyFile: string;
  readonly listen:
    | { readonly kind: "tls"; readonly identityFile: string; readonly host?: string }
    | { readonly kind: "insecure-local" };
  readonly port: number;
  readonly threads: number | undefined;
}

/** Parses `torvel worker` flags: TLS with --identity, or plaintext on loopback with --insecure-local. */
export function parseWorkerFlags(
  argv: readonly string[],
): { ok: true; value: WorkerFlags } | { ok: false; message: string } {
  let values: {
    "key-file"?: string;
    identity?: string;
    "insecure-local"?: boolean;
    host?: string;
    port?: string;
    threads?: string;
  };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        "key-file": { type: "string" },
        identity: { type: "string" },
        "insecure-local": { type: "boolean" },
        host: { type: "string" },
        port: { type: "string" },
        threads: { type: "string" },
      },
    }));
  } catch (err) {
    return {
      ok: false,
      message: `${err instanceof Error ? err.message : String(err)}\n${WORKER_USAGE}`,
    };
  }
  const port = Number(values.port ?? "7341");
  const threads = values.threads === undefined ? undefined : Number(values.threads);
  const keyFile = values["key-file"];
  if (
    keyFile === undefined ||
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65_535 ||
    (threads !== undefined && (!Number.isInteger(threads) || threads < 1))
  ) {
    return { ok: false, message: WORKER_USAGE };
  }
  let listen: WorkerFlags["listen"];
  if (values["insecure-local"] === true) {
    if (values.identity !== undefined || values.host !== undefined) {
      return {
        ok: false,
        message:
          "--insecure-local listens on 127.0.0.1 only, without TLS: it takes neither --host nor --identity.",
      };
    }
    listen = { kind: "insecure-local" };
  } else if (values.identity === undefined) {
    return {
      ok: false,
      message: `A worker needs --identity <file> for TLS (torvel worker identity <file> makes one), or --insecure-local for plaintext on this machine only.\n${WORKER_USAGE}`,
    };
  } else {
    listen = {
      kind: "tls",
      identityFile: values.identity,
      ...(values.host === undefined ? {} : { host: values.host }),
    };
  }
  return { ok: true, value: { keyFile, listen, port, threads } };
}
