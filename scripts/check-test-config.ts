// Proves the shared test settings (vitest.shared.ts) reach every project, that a `.only` left
// in a test fails the run under CI, and that tests starting Node processes run in the heavy lane. Projects with their own config file inherit nothing from the
// root, so a new one that forgets `...sharedTest` would otherwise retry flaky tests or let `.only`
// skip the suite in CI without anyone noticing.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createVitest } from "vitest/node";
import { HEAVY } from "../packages/fixtures/vitest.config.ts";

const ROOT = join(import.meta.dirname, "..");
const errors: string[] = [];

const vitest = await createVitest({ run: true, watch: false, root: ROOT });
try {
  for (const project of vitest.projects) {
    const { retry, allowOnly } = project.config;
    if (retry !== 0) errors.push(`${project.name}: retry is ${String(retry)}, expected 0`);
    if (allowOnly !== !process.env.CI)
      errors.push(`${project.name}: allowOnly is ${allowOnly}, expected !process.env.CI`);
  }
  if (vitest.projects.length === 0) errors.push("no Vitest projects resolved");
} finally {
  await vitest.close();
}

const PROBE = join(ROOT, "packages/model/test/__test_config_probe__.test.ts");
const bin = join(ROOT, "node_modules/.bin/vitest");
/** Runs `source` as a test file with exactly the given switches set; true when it passes. */
const probePasses = (source: string, switches: { CI?: string; TORVEL_FAKE_TIMERS?: string }) => {
  const { CI: _ci, TORVEL_FAKE_TIMERS: _fake, ...env } = process.env;
  try {
    writeFileSync(PROBE, source);
    const run = spawnSync(bin, ["run", PROBE], { cwd: ROOT, env: { ...env, ...switches } });
    return run.status === 0;
  } finally {
    rmSync(PROBE, { force: true });
  }
};

const ONLY =
  'import { test } from "vitest";\ntest.only("focused", () => {});\ntest("skipped", () => {});\n';
if (!probePasses(ONLY, {})) errors.push(".only probe fails without CI");
if (probePasses(ONLY, { CI: "1" }))
  errors.push(".only probe passes with CI=1; allowOnly must be false in CI");

// The prepared fake-timer switch (docs/audits/fake-timers.md) must keep working while it is off.
const FAKE = (on: boolean) =>
  `import { expect, test, vi } from "vitest";\ntest("clocks", () => expect(vi.isFakeTimers()).toBe(${on}));\n`;
if (!probePasses(FAKE(false), {}))
  errors.push("tests run on fake timers without TORVEL_FAKE_TIMERS");
if (!probePasses(FAKE(true), { TORVEL_FAKE_TIMERS: "1" }))
  errors.push("TORVEL_FAKE_TIMERS=1 does not put tests on fake timers (vitest.shared.ts)");

// A test that starts a Node process (a CLI, the server, a fixture script) waits seconds for it to
// type-strip its imports, and far longer under a full run's load: such files time out in the
// parallel lanes. They belong in HEAVY (packages/fixtures/vitest.config.ts), run one at a time.
const startsNode = (source: string) => /process\.execPath|spawnServer\(/.test(source);
if (!startsNode("spawn(process.execPath, [script])") || startsNode('spawn("git", ["show"])'))
  errors.push("the Node-process detector no longer tells a Node child from another program");
const heavy = new Set(HEAVY.map((f) => relative(ROOT, join(ROOT, "packages/fixtures", f))));
const testFiles = execFileSync("git", ["ls-files", "*.test.ts", "*.test.tsx"], { cwd: ROOT })
  .toString()
  .split("\n")
  .filter((f) => f.length > 0);
const outside = testFiles.filter(
  (f) => !heavy.has(f) && startsNode(readFileSync(join(ROOT, f), "utf8")),
);
for (const f of outside)
  errors.push(`${f} starts a Node process: list it in HEAVY (packages/fixtures/vitest.config.ts)`);

if (errors.length > 0) {
  for (const error of errors) console.error(error);
  process.exit(1);
}
console.log(
  `Test config: ${vitest.projects.length} projects share retry 0 and allowOnly !CI; the fake-timer switch works; ${heavy.size} heavy files hold every test that starts Node`,
);
