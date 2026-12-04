import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXIT, runCli } from "../src/index.ts";

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    terminal: true,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

async function piped(...argv: string[]) {
  const out: string[] = [];
  const code = await runCli(argv, { out: (t) => out.push(t), err: () => {}, terminal: false });
  return { code, json: JSON.parse(out.join("\n")) };
}

describe("cli", () => {
  it("prints JSON when stdout is not a terminal, with recovery steps on errors", async () => {
    const ok = await piped("model.inspect", "--sample", "warehouse");
    expect(ok.code).toBe(EXIT.ok);
    expect(ok.json.objects.length).toBeGreaterThan(0);
    const missing = await piped("model.get_object", "--sample", "warehouse", "--id", "nope");
    expect(missing.code).toBe(EXIT.notFound);
    expect(missing.json.error).toMatchObject({ code: "not_found", retry: "reread_then_retry" });
    expect(missing.json.error.next).toMatch(/model\.inspect/);
    const catalog = await piped("catalog");
    expect(catalog.json.commands[0]).not.toHaveProperty("inputSchema");
    const one = await piped("catalog", "--name", "model.apply");
    expect(one.json.commands[0]).toHaveProperty("inputSchema");
  });

  it("pages audit.list with a cursor and rejects a malformed one", async () => {
    const page = await piped("audit.list", "--sample", "warehouse", "--limit", "1");
    expect(page.code).toBe(EXIT.ok);
    expect(page.json).toMatchObject({ total: expect.any(Number) });
    expect(page.json.entries.length).toBeLessThanOrEqual(1);
    expect(Object.keys(page.json).sort()).toEqual(["entries", "nextCursor", "total"]);
    const bad = await piped("audit.list", "--cursor", "abc");
    expect(bad.json.error).toMatchObject({ code: "invalid_input" });
  });

  it("prints what a change does in model names, a new scenario's patches included", async () => {
    const r = await cli(
      "scenario.create",
      "--sample",
      "production-line",
      "--expectedRevision",
      "1",
      "--scenario",
      '{"id":"peak","name":"Peak demand, third assembly station","patches":[{"objectId":"proc_assembly","path":["capacity"],"value":3}]}',
    );
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain('+ scenario "Peak demand, third assembly station"');
    expect(r.out).toContain("Assembly · capacity 2 → 3");
  });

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
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
    expect((await cli("project.save", "--sample", "warehouse", "--path", dir)).code).toBe(EXIT.ok);
    const removed = await cli(
      "model.apply",
      "--project",
      dir,
      "--ops",
      '[{"op":"remove_object","id":"q_dock"}]',
      "--save",
    );
    // The edit is applied and saved, but it introduced validation errors: exit 3, not 0.
    expect(removed.code).toBe(EXIT.validation);
    expect(removed.err).toContain("check failed (kept)");
    const v = await cli("model.validate", "--project", dir, "--json");
    expect(v.code).toBe(EXIT.validation);
    expect(JSON.parse(v.out).ok).toBe(false);
    const run = await cli("run", dir, "--json");
    expect(run.code).toBe(EXIT.validation);
    expect(JSON.parse(run.out).error.code).toBe("validation_failed");
  });

  it("fails safely on a malformed project file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
    await writeFile(join(dir, "project.json"), "{ nope");
    const r = await cli("project.info", "--project", dir);
    expect(r.code).toBe(EXIT.file);
    expect(r.err).toContain("malformed_file");
  });

  it("opens a project read-only with --read-only: runs work, edits exit 6", async () => {
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
    await cli("project.save", "--sample", "warehouse", "--path", dir);
    const edit = await piped(
      "scenario.delete",
      "--project",
      dir,
      "--read-only",
      "--id",
      "anything",
    );
    expect(edit.code).toBe(EXIT.refused);
    expect(edit.json.error).toMatchObject({ code: "read_only", retry: "ask_user" });
    const run = await cli("run", dir, "--read-only", "--replications", "1");
    expect(run.code).toBe(EXIT.ok);
  });

  it("runs a project with human-readable duration flags", async () => {
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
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
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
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

  it("runs env.reset / env.step over JSON lines, the same for the same seed and actions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
    await cli("project.save", "--sample", "production-line", "--path", dir);
    const rule = { kind: "external", to: ["sink_shipped", "delay_rework", "sink_scrap"] };
    const ops = [{ op: "update_object", id: "router_quality", changes: { rule } }];
    const applied = await cli(
      "model.apply",
      "--project",
      dir,
      "--input",
      JSON.stringify({ ops }),
      "--save",
    );
    expect(applied.code, applied.err).toBe(EXIT.ok);
    const lines = [
      '{"op":"step","action":0}',
      '{"op":"reset","seed":3,"horizon":{"value":2,"unit":"h"}}',
      '{"op":"step","action":0}',
      '{"op":"step","action":7}',
      "not json",
      '{"op":"step","action":1}',
    ];
    const play = async () => {
      const out: string[] = [];
      const code = await runCli(["env", dir], {
        out: (t) => out.push(t),
        err: () => {},
        terminal: false,
        lines: () => lines,
      });
      expect(code).toBe(EXIT.ok);
      return out.map((t) => JSON.parse(t));
    };
    const first = await play();
    expect(first).toHaveLength(lines.length);
    expect(first[0].error.code).toBe("invalid_input");
    expect(first[1].observation.decisionPoint).toBe("router_quality");
    expect(first[1].observation.options).toHaveLength(3);
    expect(first[2].info.step).toBe(1);
    expect(first[3].error.code).toBe("invalid_input");
    expect(first[4].error.code).toBe("invalid_input");
    expect(first[5].info.step).toBe(2);
    const strip = (o: { envId?: string }[]) => o.map(({ envId: _, ...rest }) => rest);
    expect(strip(await play())).toEqual(strip(first));
  });

  it("prints comparisons with units and the paired difference", async () => {
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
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
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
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

describe("datasets on the CLI", () => {
  it("records a dataset, runs and prints it as CSV", async () => {
    const dir = await mkdtemp(join(tmpdir(), "torvel-cli-"));
    const file = join(dir, "s.json");
    await writeFile(
      file,
      JSON.stringify({
        steps: [
          { command: "sample.open", input: { name: "warehouse" } },
          { command: "project.info", input: {} },
          {
            command: "results.dataset_set",
            input: {
              expectedRevision: { $ref: "1.revision" },
              dataset: {
                id: "wip",
                name: "Work in process",
                expr: "wip()",
                sample: { kind: "interval", every: { value: 30, unit: "min" } },
              },
            },
          },
          {
            command: "simulation.start",
            input: {
              replications: 2,
              horizon: { value: 2, unit: "h" },
              warmup: { value: 0, unit: "s" },
              wait: true,
            },
          },
          {
            command: "results.series",
            input: {
              runId: { $ref: "3.runId" },
              series: { kind: "dataset", datasetId: "wip" },
              format: "csv",
            },
          },
        ],
      }),
    );
    const r = await cli("script", file, "--json");
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain("time_seconds,mean,ci95_lower,ci95_upper");
    expect(r.out).toContain("1800,");
  });
});

describe("agent skills and built-in checks on the CLI", () => {
  it("torvel skill lists skills, prints one, and refuses unknown names", async () => {
    const list = await cli("skill");
    expect(list.code).toBe(EXIT.ok);
    expect(list.out.split("\n")).toContain("torvel-modeling");
    const one = await cli("skill", "torvel-modeling");
    expect(one.out).toMatch(/^---\nname: torvel-modeling\n/);
    const file = await cli("skill", "torvel-modeling", "reference.md");
    expect(file.code).toBe(EXIT.ok);
    const unknown = await cli("skill", "nope");
    expect(unknown.code).toBe(EXIT.usage);
    expect(unknown.err).toContain("torvel-modeling");
  });

  it("names the closest command for a typo in CLI JSON", async () => {
    const typo = await piped("model.inspct", "--sample", "warehouse");
    expect(typo.code).toBe(EXIT.usage);
    expect(typo.json.error.message).toContain("Closest: model.inspect.");
  });

  it("exits 3 when a run misses its expectation, keeping and printing the result", async () => {
    const r = await piped(
      "simulation.start",
      "--sample",
      "warehouse",
      "--replications",
      "2",
      "--wait",
      "true",
      "--expect",
      JSON.stringify([{ metric: { scope: "system", metric: "throughputPerHour" }, min: 1e9 }]),
    );
    expect(r.code).toBe(EXIT.validation);
    expect(r.json.expectation.ok).toBe(false);
    expect(r.json.runId).toEqual(expect.any(String));
  });
});
