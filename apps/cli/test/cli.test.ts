import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXIT, runCli } from "../src/index.ts";

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("cli", () => {
  it("maps errors to documented exit codes", async () => {
    expect((await cli()).code).toBe(EXIT.usage);
    expect((await cli("model.inspect")).code).toBe(EXIT.notFound);
    expect((await cli("no.such")).code).toBe(EXIT.usage);
    expect((await cli("model.get_object", "--sample", "warehouse", "--id", "nope")).code).toBe(
      EXIT.notFound,
    );
    expect((await cli("project.open", "--path", "/definitely/not/here")).code).toBe(EXIT.notFound);
  });

  it("returns 3 when validation finds errors and prints JSON errors with --json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unbuilt-cli-"));
    expect((await cli("project.save", "--sample", "warehouse", "--path", dir)).code).toBe(EXIT.ok);
    const removed = await cli(
      "model.apply",
      "--project",
      dir,
      "--ops",
      '[{"op":"remove_object","id":"q_dock"}]',
      "--save",
    );
    expect(removed.code).toBe(EXIT.ok);
    const v = await cli("model.validate", "--project", dir, "--json");
    expect(v.code).toBe(EXIT.validation);
    expect(JSON.parse(v.out).ok).toBe(false);
    const run = await cli("run", dir, "--json");
    expect(run.code).toBe(EXIT.validation);
    expect(JSON.parse(run.out).error.code).toBe("validation_failed");
  });

  it("fails safely on a malformed project file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unbuilt-cli-"));
    await writeFile(join(dir, "project.json"), "{ nope");
    const r = await cli("project.info", "--project", dir);
    expect(r.code).toBe(EXIT.file);
    expect(r.err).toContain("malformed_file");
  });

  it("runs a project with human-readable duration flags", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unbuilt-cli-"));
    await cli("project.save", "--sample", "warehouse", "--path", dir);
    const r = await cli(
      "run",
      dir,
      "--replications",
      "2",
      "--seed",
      "5",
      "--horizon",
      "2 h",
      "--warmup",
      "0 s",
    );
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain("seeds 5, 6");
    expect(r.out).toMatch(/^ {2}Throughput +\d+\.\d{2} ± \d+\.\d{2} +\/h$/m);
    const bad = await cli("run", dir, "--horizon", "2 parsecs");
    expect(bad.code).toBe(EXIT.usage);
  });

  it("prints run metrics grouped, with units and consistent precision, and only where they apply", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unbuilt-cli-"));
    await cli("project.save", "--sample", "production-line", "--path", dir);
    const flags = ["--replications", "3", "--horizon", "8 h", "--warmup", "0 s"];
    const r = await cli("run", dir, ...flags);
    expect(r.code).toBe(EXIT.ok);
    const sections = r.out.split("\n\n");
    const section = (title: string) => sections.find((s) => s.startsWith(`${title}\n`)) ?? "";
    expect(section("System")).toMatch(/^ {2}Arrivals +\d+\.\d ± \d+\.\d +entities$/m);
    expect(section("System")).toMatch(/^ {2}Queue wait \(mean\) +\d+\.\d ± \d+\.\d +s$/m);
    const service = section("proc_assembly (Service)");
    expect(service).toMatch(/^ {2}Utilization +\d+\.\d ± \d+\.\d +%$/m);
    expect(service).toMatch(/^ {2}Occupancy \(mean\) +\d+\.\d{2} ± \d+\.\d{2} +entities$/m);
    expect(section("q_raw (Queue)")).not.toContain("Utilization");
    // Sources, sinks and routers have no applicable summary metric: no rows, no "—  —  0".
    expect(r.out).not.toContain("sink_shipped");
    expect(r.out).not.toMatch(/—.*—/);

    const json = await cli("run", dir, ...flags, "--json");
    const parsed = JSON.parse(json.out);
    expect(parsed.summary.metrics["system.throughputPerHour"].kind).toBe("interval");
    expect(Object.keys(parsed.summary.metrics)).not.toContain("object.sink_shipped.occupancyMean");
  });

  it("prints comparisons with units and the paired difference", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unbuilt-cli-"));
    const file = join(dir, "s.json");
    const start = {
      replications: 2,
      seed: 1,
      horizon: { value: 2, unit: "h" },
      warmup: { value: 0, unit: "s" },
      wait: true,
    };
    await writeFile(
      file,
      JSON.stringify({
        steps: [
          { command: "sample.open", input: { name: "warehouse" } },
          { command: "simulation.start", input: start },
          { command: "simulation.start", input: start },
          {
            command: "results.compare",
            input: {
              baseRunId: { $ref: "1.runId" },
              candidateRunId: { $ref: "2.runId" },
              metrics: [{ scope: "system", metric: "throughputPerHour" }],
            },
          },
        ],
      }),
    );
    const r = await cli("script", file);
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain("system.throughputPerHour (Throughput)");
    expect(r.out).toMatch(/^ {2}difference +0\.00 ± 0\.00 \/h$/m);
  });

  it("runs scripts with references between steps", async () => {
    const dir = await mkdtemp(join(tmpdir(), "unbuilt-cli-"));
    const file = join(dir, "s.json");
    await writeFile(
      file,
      JSON.stringify({
        steps: [
          { command: "sample.open", input: { name: "warehouse" } },
          {
            command: "simulation.start",
            input: {
              replications: 1,
              horizon: { value: 1, unit: "h" },
              warmup: { value: 0, unit: "s" },
              wait: true,
            },
          },
          {
            command: "results.export",
            input: { runId: { $ref: "1.runId" }, format: "csv", path: join(dir, "out.csv") },
          },
        ],
      }),
    );
    const r = await cli("script", file, "--json");
    expect(r.code).toBe(EXIT.ok);
    expect(await readFile(join(dir, "out.csv"), "utf8")).toContain("throughput_per_hour");
  });
});
