import { readFile } from "node:fs/promises";
import { TorvelError } from "@torvel/contracts";
import { connectWorker, parseWorkerEndpoint, parseWorkerKey } from "@torvel/experiments/remote";
import { z } from "zod";
import { buildCommit } from "../build-info.ts";
import { defineCommand } from "../command.ts";
import type { Session } from "../session.ts";

const WorkerUrl = z
  .url({ protocol: /^https?$/ })
  .transform((u) => new URL(u).origin)
  .describe(
    "The worker's origin: https://host:7341, or http://127.0.0.1:port only for a worker on this machine started with --insecure-local.",
  );

const WorkerEntry = z
  .object({ url: z.string(), concurrency: z.number().int(), build: z.string() })
  .strict();

const WorkerList = z
  .object({
    workers: z.array(WorkerEntry),
    /** Replications experiments and studies run at once: the workers' total, else this machine's. */
    concurrency: z.number().int(),
    /** Where the next experiment runs. */
    runsOn: z.enum(["local", "remote"]),
  })
  .strict();

function listing(session: Session) {
  const workers = session.workers.list();
  return {
    workers: workers.map((w) => ({
      url: w.url,
      concurrency: w.hello.concurrency,
      build: w.hello.build,
    })),
    concurrency: session.experimentExecutor.concurrency,
    runsOn: workers.length > 0 ? ("remote" as const) : ("local" as const),
  };
}

export const workersConnect = defineCommand({
  name: "workers.connect",
  title: "Connect worker",
  use: "Use to run experiments and studies on another machine the user started `torvel worker` on.",
  description:
    "Checks a remote worker and adds it: its TLS certificate must have the fingerprint the worker printed, and it must hold the same key file (the key is never shown or logged). From then on experiments and studies run on the connected workers instead of here, with results identical to a local run for the same seeds. Only the model document and run settings are sent, never code. Plain http:// is refused except to this machine's loopback, and a worker running a different Torvel build is refused.",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: true },
  ui: { label: "Connect Worker", icon: "plug" },
  input: {
    url: WorkerUrl,
    keyFile: z.string().min(1).describe("Path to the worker key file (from `torvel worker key`)."),
    fingerprint: z
      .string()
      .optional()
      .describe(
        "The worker certificate's sha256 fingerprint, as the worker printed it. Required for https.",
      ),
  },
  output: WorkerList,
  examples: [
    {
      title: "A worker on another machine",
      input: {
        url: "https://10.0.0.12:7341",
        keyFile: "./worker.key",
        fingerprint: "sha256:3f9a5c0e1b7d24c8a6e0f1d2b3c4a5e6f708192a3b4c5d6e7f8091a2b3c4d5e6",
      },
    },
  ],
  handler: async (input, { session, actor }) => {
    const endpoint = parseWorkerEndpoint(input.url, input.fingerprint);
    if (!endpoint.ok) throw new TorvelError("invalid_input", endpoint.message);
    const path = session.resolvePath(actor, input.keyFile);
    const text = await readFile(path, "utf8").catch(() => {
      throw new TorvelError("not_found", `Cannot read the key file ${path}`);
    });
    const key = parseWorkerKey(text);
    if (key === null) {
      throw new TorvelError(
        "invalid_input",
        `${path} is not a worker key (64 or more hex characters); make one with torvel worker key <file>.`,
      );
    }
    const worker = await connectWorker({ endpoint: endpoint.value, key });
    if (!worker.ok) throw new TorvelError("not_available", worker.message);
    const build = buildCommit();
    if (worker.value.hello.build !== build) {
      throw new TorvelError(
        "not_available",
        `The worker runs build ${worker.value.hello.build}, this session ${build}; results would not be comparable. Run the same Torvel build on both.`,
      );
    }
    session.workers.add(worker.value);
    return listing(session);
  },
});

export const workersList = defineCommand({
  name: "workers.list",
  title: "List workers",
  use: "Use to see whether experiments run here or on remote workers, and how many replications run at once.",
  description:
    "The connected remote workers (URL, replications at once, build) and where the next experiment or study runs.",
  scope: "read",
  ui: { label: "Workers", icon: "network" },
  input: {},
  output: WorkerList,
  examples: [{ title: "Connected workers", input: {} }],
  handler: (_input, { session }) => listing(session),
});

export const workersDisconnect = defineCommand({
  name: "workers.disconnect",
  title: "Disconnect worker",
  use: "Use to stop sending new experiments to a remote worker.",
  description:
    "Removes a connected worker; experiments already running keep it until they finish. With none left, experiments run here again.",
  scope: "run",
  effects: { destructive: true, idempotent: true, openWorld: false },
  ui: { label: "Disconnect Worker", icon: "link-off" },
  input: { url: WorkerUrl },
  output: WorkerList,
  examples: [{ title: "Stop using a worker", input: { url: "https://10.0.0.12:7341" } }],
  handler: (input, { session }) => {
    if (!session.workers.remove(input.url)) {
      throw new TorvelError("not_found", `No worker at ${input.url}; workers.list shows them.`);
    }
    return listing(session);
  },
});
