import { readFile } from "node:fs/promises";
import { TorvelError } from "@torvel/contracts";
import { helloWorker, parseWorkerKey } from "@torvel/experiments/remote";
import { z } from "zod";
import { buildCommit } from "../build-info.ts";
import { defineCommand } from "../command.ts";
import type { Session } from "../session.ts";

const WorkerUrl = z
  .url({ protocol: /^https?$/ })
  .transform((u) => new URL(u).origin)
  .describe("The worker's http(s) origin, e.g. http://127.0.0.1:7341 (an SSH tunnel's local end).");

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
    "Checks a remote worker with the key file both sides hold (the key is never shown or logged) and adds it: from then on experiments and studies run on the connected workers instead of here, with results identical to a local run for the same seeds. Only the model document and run settings are sent, never code. Refused when the worker runs a different Torvel build.",
  scope: "run",
  effects: { destructive: false, idempotent: true, openWorld: true },
  ui: { label: "Connect Worker", icon: "plug" },
  input: {
    url: WorkerUrl,
    keyFile: z.string().min(1).describe("Path to the worker key file (from `torvel worker key`)."),
  },
  output: WorkerList,
  examples: [
    {
      title: "A worker behind an SSH tunnel",
      input: { url: "http://127.0.0.1:7341", keyFile: "./worker.key" },
    },
  ],
  handler: async (input, { session, actor }) => {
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
    const hello = await helloWorker({ url: input.url, key });
    if (!hello.ok) throw new TorvelError("not_available", hello.message);
    const build = buildCommit();
    if (hello.value.build !== build) {
      throw new TorvelError(
        "not_available",
        `The worker runs build ${hello.value.build}, this session ${build}; results would not be comparable. Run the same Torvel build on both.`,
      );
    }
    session.workers.add({ url: input.url, key, hello: hello.value });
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
  examples: [{ title: "Stop using a worker", input: { url: "http://127.0.0.1:7341" } }],
  handler: (input, { session }) => {
    if (!session.workers.remove(input.url)) {
      throw new TorvelError("not_found", `No worker at ${input.url}; workers.list shows them.`);
    }
    return listing(session);
  },
});
