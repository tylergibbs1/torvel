// Unused files, dependencies and exports, held to a ratchet: knip.baseline.json records today's
// count per issue type and a count may only go down. Code that predates the check is baselined,
// not deleted; anything new that is unused fails here, and so does a stale knip.jsonc entry.
//   node scripts/check-knip.ts            compare with the baseline
//   node scripts/check-knip.ts --update   lower the baseline to today's counts (never raises it)
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const BASELINE = join(ROOT, "knip.baseline.json");
// An unused file the run must report, so a config that hides everything cannot pass.
const PROBE = "packages/model/src/__knip_probe__.ts";

type Counts = Record<string, number>;

function runKnip(): { issues: string[]; hints: string[] } {
  try {
    writeFileSync(join(ROOT, PROBE), "export const knipProbe = 1;\n");
    const run = spawnSync(
      join(ROOT, "node_modules/.bin/knip"),
      ["--no-progress", "--no-exit-code", "--reporter", "./scripts/lib/knip-reporter.ts"],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    if (run.status !== 0) throw new Error(`knip failed:\n${run.stdout}${run.stderr}`);
    return JSON.parse(run.stdout);
  } finally {
    rmSync(join(ROOT, PROBE), { force: true });
  }
}

const { issues: all, hints } = runKnip();
const probe = `files\t${PROBE}\t${PROBE}`;
if (!all.includes(probe)) {
  console.error(`knip did not report the probe ${PROBE} as unused: the check is blind.`);
  process.exit(1);
}
const issues = all.filter((issue) => issue !== probe);
const now: Counts = {};
for (const issue of issues) {
  const type = issue.slice(0, issue.indexOf("\t"));
  now[type] = (now[type] ?? 0) + 1;
}

const baseline = JSON.parse(readFileSync(BASELINE, "utf8")) as Counts;
const types = [...new Set([...Object.keys(now), ...Object.keys(baseline)])].sort();
const rose = types.filter((t) => (now[t] ?? 0) > (baseline[t] ?? 0));
const fell = types.filter((t) => (now[t] ?? 0) < (baseline[t] ?? 0));
const line = (t: string) => `  ${t}: ${baseline[t] ?? 0} → ${now[t] ?? 0}`;

if (hints.length > 0) {
  console.error(`knip.jsonc has stale or redundant entries; remove them:\n  ${hints.join("\n  ")}`);
  process.exit(1);
}
if (process.argv.includes("--update")) {
  if (rose.length > 0) {
    console.error(`The baseline only goes down; these rose:\n${rose.map(line).join("\n")}`);
    process.exit(1);
  }
  const next = Object.fromEntries(types.map((t) => [t, now[t] ?? 0]));
  writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`knip.baseline.json lowered:\n${fell.map(line).join("\n") || "  (no change)"}`);
} else if (rose.length > 0) {
  const listed = issues.filter((issue) => rose.some((t) => issue.startsWith(`${t}\t`)));
  console.error(listed.map((issue) => issue.replaceAll("\t", "  ")).join("\n"));
  console.error(
    `\nUnused code rose above knip.baseline.json:\n${rose.map(line).join("\n")}\n` +
      "Delete or use what is listed above (an entry point knip cannot see goes in knip.jsonc).",
  );
  process.exit(1);
} else {
  for (const t of fell)
    console.log(`${line(t)} (lower: lock it in with \`pnpm check:knip --update\`)`);
  console.log("knip: at or below the baseline");
}
