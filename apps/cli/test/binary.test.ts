import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { bundleCli, makeExecutable } from "../scripts/build-binary.ts";
import { EXIT, runCli } from "../src/index.ts";

const run = promisify(execFile);

const EXPERIMENT = {
  name: "Third operator",
  horizon: { value: 12, unit: "h" },
  warmup: { value: 1, unit: "h" },
  replications: 4,
  seedPolicy: { kind: "sequential", baseSeed: 17 },
  candidates: [
    { id: "ops3", patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }] },
  ],
  objectives: [{ metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" }],
};

const STEPS = [
  { command: "sample.open", input: { name: "production-line" } },
  { command: "experiment.run", input: { definition: EXPERIMENT, wait: true } },
  {
    command: "results.get",
    input: { experimentId: { $ref: "1.experimentId" }, responseFormat: "detailed" },
  },
];

let dir = "";
let exe = "";
beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "torvel-binary-")));
  exe = makeExecutable(await bundleCli(dir), dir);
}, 180_000);

/** The stored experiment result from a script's outputs. */
const resultOf = (out: string) => (JSON.parse(out) as { result?: unknown }[]).at(-1)?.result;

describe("the single-file torvel executable", () => {
  it("runs an experiment on its worker threads with the same result as the source CLI", async () => {
    const script = join(dir, "script.json");
    await writeFile(script, JSON.stringify({ steps: STEPS }));
    const packaged = await run(exe, ["script", script, "--json"], {
      cwd: dir,
      maxBuffer: 64 * 1024 * 1024,
    });
    const out: string[] = [];
    const code = await runCli(["script", script, "--json"], {
      out: (t) => out.push(t),
      err: () => {},
      terminal: false,
    });
    expect(code).toBe(EXIT.ok);
    expect(resultOf(packaged.stdout)).toMatchObject({
      status: "completed",
      arms: [
        { id: "baseline", status: "completed" },
        { id: "ops3", status: "completed" },
      ],
    });
    expect(resultOf(packaged.stdout)).toEqual(resultOf(out.join("\n")));
  }, 120_000);

  it("reports the commit it was built from", async () => {
    const { stdout } = await run(exe, ["system.version", "--json"]);
    expect(JSON.parse(stdout)).toMatchObject({ commit: expect.stringMatching(/^[0-9a-f]{40}$/) });
  });

  it("sets agent clients up to start the executable itself, and doctor finds it whole", async () => {
    const home = join(dir, "home");
    await mkdir(home);
    const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: dir };
    await run(exe, ["mcp", "setup", "claude-code"], { env });
    const config = JSON.parse(await readFile(join(home, ".claude.json"), "utf8"));
    expect(config.mcpServers.torvel).toMatchObject({ command: exe, args: ["mcp"] });
    const doctor = await run(exe, ["doctor", "--json"], { env }).catch(
      (e: { stdout: string }) => e,
    );
    const checks = (JSON.parse(doctor.stdout) as { checks: { id: string; status: string }[] })
      .checks;
    const status = Object.fromEntries(checks.map((c) => [c.id, c.status]));
    expect(status).toMatchObject({ node: "ok", cli: "ok", "client.claude-code": "ok" });
  });
});
