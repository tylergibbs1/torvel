// Tier-2 cross-simulator validation against Ciw. Run with `pnpm validate:ciw`.
// Usage: CIW_VENV=<venv> node tools/validation/ciw/src/main.ts [--reps N] [model ids...]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ENGINE_VERSION } from "@torvel/engine";
import { compareModel } from "./compare.ts";
import { emitCiw } from "./emit-ciw.ts";
import { emitTorvel } from "./emit-torvel.ts";
import { kpisFor } from "./kpis.ts";
import { MODELS } from "./models.ts";
import { type ModelResult, modelVerdict, renderMarkdown } from "./report.ts";
import { type OracleVersions, runCiw, venvPython } from "./run-ciw.ts";
import { runTorvel } from "./run-torvel.ts";

const ROOT = new URL("../../../../", import.meta.url).pathname;
const OUT = join(ROOT, "tools/validation/ciw/out");
const REPORT = join(ROOT, "docs/audits/validation-ciw.md");

function parseArgs(argv: readonly string[]): { reps: number | null; ids: string[] } {
  const ids: string[] = [];
  let reps: number | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--reps") {
      reps = Number(argv[++i]);
      if (!(Number.isInteger(reps) && reps >= 2)) throw new Error("--reps needs an integer >= 2");
    } else ids.push(a);
  }
  const unknown = ids.filter((id) => !MODELS.some((m) => m.id === id));
  if (unknown.length > 0)
    throw new Error(
      `unknown model(s): ${unknown.join(", ")}; known: ${MODELS.map((m) => m.id).join(", ")}`,
    );
  return { reps, ids };
}

async function main(): Promise<void> {
  const python = venvPython(process.env);
  const { reps, ids } = parseArgs(process.argv.slice(2));
  const models = ids.length === 0 ? MODELS : MODELS.filter((m) => ids.includes(m.id));
  const results: ModelResult[] = [];
  let oracle: OracleVersions | null = null;
  for (const spec of models) {
    const model = reps === null ? spec : { ...spec, replications: reps };
    const dir = join(OUT, model.id);
    mkdirSync(dir, { recursive: true });
    const project = emitTorvel(model);
    writeFileSync(join(dir, "project.json"), `${JSON.stringify(project, null, 2)}\n`);
    const script = join(dir, "ciw_model.py");
    writeFileSync(script, emitCiw(model));
    const kpis = kpisFor(model);

    const started = performance.now();
    const ciwRun = runCiw(python, script, join(dir, "ciw.json"), model.replications, kpis);
    const torvel = runTorvel(project, kpis);
    const ciw = await ciwRun;
    oracle = ciw.versions;
    const comparisons = compareModel(kpis, ciw.samples, torvel);
    const result = { model, replications: model.replications, comparisons };
    results.push(result);
    const secs = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`${model.id}: ${modelVerdict(result)} (${secs} s)`);
  }
  if (oracle === null) return;
  const report = {
    date: new Date().toISOString().slice(0, 10),
    oracle,
    engineVersion: ENGINE_VERSION,
    results,
  };
  writeFileSync(join(OUT, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(REPORT, renderMarkdown(report));
  // The report is checked in and `pnpm check` runs biome on it: format it here, not by hand.
  execFileSync(join(ROOT, "node_modules/.bin/biome"), ["format", "--write", REPORT], {
    stdio: "ignore",
  });
  console.log(`Wrote ${REPORT}`);
  if (results.some((r) => modelVerdict(r) === "FAIL")) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 2;
});
