// Proves that lint guards actually fire in every package, including packages
// with their own biome.json (nested configs resolve override globs relative to
// themselves, which once silently disabled the test-sleep ban in apps/web and
// packages/ui).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PROBE = "__lint_guard_probe__.test.ts";
const PEER = "__lint_guard_peer__.ts";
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
    message: "Promise<Promise<",
    source:
      'export async function f(): Promise<Promise<string>> {\n  return Promise.resolve("");\n}\n',
  },
  // Per-kind behaviour is a KindTable (apps/web/src/data/block-kinds.ts), not a switch.
  {
    rule: "plugin",
    message: "Switch over block kinds",
    source:
      'export function f(k: "processor" | "sink"): number {\n  switch (k) {\n    case "processor":\n      return 1;\n    default:\n      return 0;\n  }\n}\n',
  },
  // Stops reach the wait-for graph structurally, never by a node's own report.
  {
    rule: "plugin",
    message: "Stall reported by hand",
    source: "export const report = (ctx: { stalled(w: object): void }): void => ctx.stalled({});\n",
  },
  // A status set is named once as an exhaustive table (docs/audits/implicit-state.md).
  {
    rule: "plugin",
    message: "Status set written inline",
    source:
      'export const live = (status: string): boolean =>\n  status === "running" || status === "paused";\n',
  },
  // ...but two different subjects compared to one status are not a set.
  {
    rule: "plugin",
    message: "Status set written inline",
    quiet: true,
    source:
      'export const anyFailed = (a: { status: string }, b: { status: string }): boolean =>\n  a.status === "failed" || b.status === "failed";\n',
  },
  // Modules never import each other: a value re-exported round a cycle is undefined when the
  // first module evaluates (forms.tsx and storage-forms.tsx once did this to `fieldsFor`).
  {
    rule: "lint/suspicious/noImportCycles",
    source: `import { b } from "./${PEER}";\nexport const a = (): number => b;\n`,
    peer: `import { a } from "./${PROBE}";\nexport const b = 1;\nexport const c = a;\n`,
  },
];

const testDirs = ["packages", "apps"].flatMap((group) =>
  readdirSync(group)
    .map((name) => join(group, name, "test"))
    .filter((dir) => existsSync(dir)),
);

let failed = false;
for (const { rule, message, source, peer, quiet = false } of guards) {
  const probes = testDirs.map((dir) => join(dir, PROBE));
  try {
    for (const probe of probes) writeFileSync(probe, source);
    if (peer !== undefined) for (const dir of testDirs) writeFileSync(join(dir, PEER), peer);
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
      // A diagnostic's header names the file and rule; its message follows on the next lines.
      const header = `${escapeRegExp(probe)}:\\d+:\\d+ ${escapeRegExp(rule)}\\b`;
      const pattern = message
        ? `${header}[^\\n]*\\n[^\\n]*\\n?[^\\n]*${escapeRegExp(message)}`
        : header;
      // A quiet probe proves the rule's precision: it must not fire on this source.
      if (new RegExp(pattern).test(output) === quiet) {
        console.error(
          `lint guard ${message ?? rule} ${quiet ? "fires on a quiet probe" : "does not fire"} in ${probe}`,
        );
        failed = true;
      }
    }
  } finally {
    for (const probe of probes) rmSync(probe, { force: true });
    for (const dir of testDirs) rmSync(join(dir, PEER), { force: true });
  }
}

if (failed) process.exit(1);
console.log(`lint guards fire in ${testDirs.length} test folders`);
