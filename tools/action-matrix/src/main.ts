import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { BASELINE_FILE, compare, type Matrix, parseMatrix, runMatrix } from "./matrix.ts";

const USAGE = `node tools/action-matrix/src/main.ts [--bless]
  Tries every ordinary edit on every sample object (model.apply, validate, one short run) and
  compares with baseline.json. Exits 1 on a regression.
  --bless   record what passes now: newly passing and new actions join the baseline.
            A regression is never blessed; fix it, or remove the entry with a reason in the PR.`;

const { values } = parseArgs({
  options: { bless: { type: "boolean", default: false }, help: { type: "boolean" } },
});
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}

const baseline: Matrix = parseMatrix(
  JSON.parse(await readFile(BASELINE_FILE, "utf8").catch(() => "{}")),
  "baseline.json",
);
const now = await runMatrix();
const diff = compare(baseline, now);
for (const [label, keys] of Object.entries(diff)) {
  if (keys.length > 0) console.log(`${label} (${keys.length}):\n  ${keys.join("\n  ")}`);
}
if (diff.regressed.length > 0) {
  for (const k of diff.regressed) console.error(`regressed: ${k} ${baseline[k]} → ${now[k]}`);
  process.exit(1);
}
if (values.bless) {
  const kept = Object.fromEntries(diff.missing.map((k) => [k, baseline[k]]));
  const next = Object.fromEntries(
    Object.entries({ ...kept, ...now }).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  await writeFile(BASELINE_FILE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`baseline.json: ${Object.keys(next).length} actions`);
}
