// Proves that lint guards actually fire in every package, including packages
// with their own biome.json (nested configs resolve override globs relative to
// themselves, which once silently disabled the test-sleep ban in apps/web and
// packages/ui).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PROBE = "__lint_guard_probe__.test.ts";
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const guards = [
  { rule: "lint/style/noRestrictedGlobals", source: "setTimeout(() => {}, 1);\n" },
  // Icon libraries are banned in favour of the kit's own set (packages/ui/src/icon-paths.ts).
  { rule: "lint/style/noRestrictedImports", source: 'export { Play } from "lucide-react";\n' },
  {
    rule: "lint/style/noRestrictedImports",
    source: 'export { FaPlay } from "react-icons/fa";\n',
  },
  {
    rule: "plugin",
    source:
      'export async function f(): Promise<Promise<string>> {\n  return Promise.resolve("");\n}\n',
  },
];

const testDirs = ["packages", "apps"].flatMap((group) =>
  readdirSync(group)
    .map((name) => join(group, name, "test"))
    .filter((dir) => existsSync(dir)),
);

let failed = false;
for (const { rule, source } of guards) {
  const probes = testDirs.map((dir) => join(dir, PROBE));
  try {
    for (const probe of probes) writeFileSync(probe, source);
    let output = "";
    try {
      output = execFileSync("npx", ["biome", "lint", "--max-diagnostics=none", ...probes], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    }
    for (const probe of probes) {
      if (!new RegExp(`${escapeRegExp(probe)}:\\d+:\\d+ ${escapeRegExp(rule)}\\b`).test(output)) {
        console.error(`lint guard ${rule} does not fire in ${probe}`);
        failed = true;
      }
    }
  } finally {
    for (const probe of probes) rmSync(probe, { force: true });
  }
}

if (failed) process.exit(1);
console.log(`lint guards fire in ${testDirs.length} test folders`);
