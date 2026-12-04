import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { EXIT, runCli } from "../src/index.ts";

const BIN = fileURLToPath(new URL("../bin/torvel.js", import.meta.url));

async function piped(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    terminal: false,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const workers: ChildProcess[] = [];
afterAll(() => {
  for (const w of workers) w.kill("SIGTERM");
});

interface Ready {
  readonly listening: string;
  readonly fingerprint: string | null;
}

/** Starts `torvel worker` as its own process and resolves with the ready line it prints. */
async function startWorker(...args: string[]): Promise<Ready> {
  const child = spawn(process.execPath, [BIN, "worker", ...args, "--port", "0", "--threads", "2"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  workers.push(child);
  for await (const line of createInterface({ input: child.stdout })) {
    return JSON.parse(line) as Ready;
  }
  throw new Error("worker exited before listening");
}

const EXPERIMENT = {
  name: "Third operator",
  horizon: { value: 24, unit: "h" },
  warmup: { value: 2, unit: "h" },
  replications: 6,
  seedPolicy: { kind: "sequential", baseSeed: 41 },
  candidates: [
    { id: "ops3", patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }] },
  ],
  objectives: [{ metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" }],
};

/** Runs the experiment in one CLI session (after `connect` steps) and returns its stored result. */
async function experiment(dir: string, connect: unknown[]) {
  const file = join(dir, `script-${connect.length}.json`);
  const steps = [
    { command: "sample.open", input: { name: "production-line" } },
    ...connect,
    { command: "experiment.run", input: { definition: EXPERIMENT, wait: true } },
  ];
  const last = steps.length - 1;
  steps.push({
    command: "results.get",
    input: { experimentId: { $ref: `${last}.experimentId` }, responseFormat: "detailed" },
  });
  await writeFile(file, JSON.stringify({ steps }));
  const r = await piped("script", file);
  expect(r.code, r.out).toBe(EXIT.ok);
  const outputs = JSON.parse(r.out) as Record<string, unknown>[];
  return { run: outputs[last], result: (outputs.at(-1) as { result: unknown }).result };
}

describe("torvel worker", () => {
  it("runs an experiment in another process with a result identical to a local run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "torvel-worker-"));
    const keyFile = join(dir, "worker.key");
    expect((await piped("worker", "key", keyFile)).code).toBe(EXIT.ok);
    expect((await stat(keyFile)).mode & 0o077).toBe(0);
    expect((await piped("worker", "key", keyFile)).code).toBe(EXIT.internal);
    const identityFile = join(dir, "worker.identity");
    const made = await piped("worker", "identity", identityFile);
    expect(made.code).toBe(EXIT.ok);
    expect((await stat(identityFile)).mode & 0o077).toBe(0);
    const { fingerprint } = JSON.parse(made.out) as { fingerprint: string };
    // Run again, it reads the same identity rather than replacing it.
    expect(JSON.parse((await piped("worker", "identity", identityFile)).out)).toMatchObject({
      fingerprint,
    });
    const ready = await startWorker("--key-file", keyFile, "--identity", identityFile);
    expect(ready).toMatchObject({ listening: expect.stringMatching(/^https:/), fingerprint });
    const url = ready.listening;

    const local = await experiment(dir, []);
    const remote = await experiment(dir, [
      { command: "workers.connect", input: { url, keyFile, fingerprint } },
    ]);
    expect(remote.run).toMatchObject({ status: "completed", workers: 2 });
    expect(JSON.stringify(remote.result)).toBe(JSON.stringify(local.result));

    const wrongKey = join(dir, "other.key");
    await piped("worker", "key", wrongKey);
    const connect = (...args: string[]) => piped("workers.connect", "--url", url, ...args);
    const refused = await connect("--key-file", wrongKey, "--fingerprint", fingerprint);
    expect(refused.code).toBe(EXIT.internal);
    expect(JSON.parse(refused.out).error).toMatchObject({ code: "not_available" });
    const wrongPin = `sha256:${"0".repeat(64)}`;
    const impostor = await connect("--key-file", keyFile, "--fingerprint", wrongPin);
    expect(JSON.parse(impostor.out).error.message).toContain("fingerprint");
    const unpinned = await connect("--key-file", keyFile);
    expect(JSON.parse(unpinned.out).error).toMatchObject({ code: "invalid_input" });
  }, 60_000);

  it("serves plaintext only on loopback, and only when asked to", async () => {
    const dir = await mkdtemp(join(tmpdir(), "torvel-worker-"));
    const keyFile = join(dir, "worker.key");
    await piped("worker", "key", keyFile);
    const exposed = await piped(
      "worker",
      "--key-file",
      keyFile,
      "--insecure-local",
      "--host",
      "0.0.0.0",
    );
    expect(exposed.code).toBe(EXIT.usage);
    expect(exposed.err).toContain("127.0.0.1 only");
    const unsecured = await piped("worker", "--key-file", keyFile, "--host", "0.0.0.0");
    expect(unsecured.code).toBe(EXIT.usage);
    expect(unsecured.err).toContain("--identity");

    const ready = await startWorker("--key-file", keyFile, "--insecure-local");
    expect(ready).toMatchObject({
      listening: expect.stringMatching(/^http:\/\/127\.0\.0\.1:/),
      fingerprint: null,
    });
    const port = new URL(ready.listening).port;
    const local = await piped("workers.connect", "--url", ready.listening, "--key-file", keyFile);
    expect(local.code).toBe(EXIT.ok);
    const remote = await piped(
      "workers.connect",
      "--url",
      `http://192.0.2.10:${port}`,
      "--key-file",
      keyFile,
    );
    expect(remote.code).toBe(EXIT.usage);
    expect(JSON.parse(remote.out).error.message).toContain("Refusing plaintext");
  }, 60_000);
});
