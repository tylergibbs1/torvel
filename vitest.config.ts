import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { TestProjectConfiguration } from "vitest/config";
import { configDefaults, defineConfig } from "vitest/config";
import { HEAVY } from "./packages/fixtures/vitest.config.ts";
import { cliTestFiles } from "./scripts/lib/cli-test-files.ts";
import { sharedTest } from "./vitest.shared.ts";

const ROOT = import.meta.dirname;
const workspaceDirs = (group: string) =>
  readdirSync(join(ROOT, group))
    .map((name) => `${group}/${name}`)
    .filter((dir) => existsSync(join(ROOT, dir, "package.json")));

/** Every workspace is a project; one with its own vite/vitest config extends it. */
const PROJECT_DIRS = [
  ...workspaceDirs("packages"),
  ...workspaceDirs("apps"),
  "tools/validation/ciw",
  "tools/agent-evals",
  "tools/scenarios",
];
const ownConfig = (dir: string) =>
  ["vitest.config.ts", "vite.config.ts"]
    .map((file) => join(ROOT, dir, file))
    .find((file) => existsSync(file));
const packageName = (dir: string): string =>
  JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf8")).name;

// Setting up every project costs seconds; a run that names test files (`pnpm test <files>`)
// only needs the projects that own them. Undefined keeps every project.
const named = process.cwd() === ROOT ? await cliTestFiles() : undefined;
// HEAVY is relative to packages/fixtures (the heavy project's root); these are the same files from
// the repo root, so any project can hand a file to the sequential lane.
const HEAVY_FILES = HEAVY.map((f) => relative(ROOT, join(ROOT, "packages/fixtures", f)));
const owner = (file: string): string | undefined =>
  HEAVY_FILES.includes(file) ? "heavy" : PROJECT_DIRS.find((d) => file.startsWith(`${d}/`));
// A heavy file runs only in the heavy lane, never also in its own project.
const heavyIn = (dir: string) =>
  HEAVY_FILES.filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1));
const owners = named?.map(owner);
// A file no project owns keeps every project, so Vitest reports it instead of finding nothing.
const owned = owners?.every((o) => o !== undefined) ? new Set(owners) : undefined;
const wanted = (key: string) => owned?.has(key) ?? true;

const projects: TestProjectConfiguration[] = PROJECT_DIRS.filter(wanted).map((dir) => {
  const test = { name: packageName(dir), root: dir };
  const config = ownConfig(dir);
  // An inline project inherits `sharedTest` from this file; one that extends its package's own
  // config inherits that file instead, so it gets `sharedTest` here. A package config excludes its
  // own heavy files (packages/fixtures/vitest.config.ts).
  if (config) return { extends: config, test: { ...sharedTest, ...test } };
  return { test: { ...test, exclude: [...configDefaults.exclude, ...heavyIn(dir)] } };
});
if (wanted("heavy")) {
  // Timing and many-replication suites: `pnpm test` runs them after the rest, one file at a
  // time, so CPU contention from ~130 parallel files can't turn them into timeouts.
  projects.push({
    test: {
      name: "heavy",
      root: "packages/fixtures",
      include: HEAVY,
      fileParallelism: false,
      // A budget for the work (thousands of replications), not a wait: these finish in ~2 s
      // on an idle machine and must not fail because other processes share the CPU.
      testTimeout: 60_000,
    },
  });
}

export default defineConfig({ test: { ...sharedTest, projects } });
