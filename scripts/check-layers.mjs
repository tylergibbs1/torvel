// Verifies that core packages never depend on UI, 3D or Electron and never load
// the DOM type library (so DOM globals fail to compile)
// (docs/UI-ARCHITECTURE.md §2). Run with `pnpm check:layers`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const CORE = ["contracts", "engine", "model", "experiments", "commands", "persistence"];
const FORBIDDEN_MODULE =
  /^(react|react-dom|three|electron)(\/|$)|^@react-three\/|^@unbuilt\/(ui|web|desktop)(\/|$)/;
const IMPORT =
  /(?:import|export)\s[^"']*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g;

const problems = [];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* files(full);
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name)) yield full;
  }
}

function effectiveLib(tsconfigPath) {
  const config = JSON.parse(readFileSync(tsconfigPath, "utf8"));
  if (config.compilerOptions?.lib) return config.compilerOptions.lib;
  if (!config.extends) return null;
  return effectiveLib(join(tsconfigPath, "..", config.extends));
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

for (const pkg of CORE) {
  const dir = join(root, "packages", pkg);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  } catch {
    continue; // package not created yet
  }
  // DOM globals are enforced by the compiler: core packages must not load the DOM lib.
  const lib = effectiveLib(join(dir, "tsconfig.json"));
  if (lib === null || lib.some((l) => /^dom/i.test(l))) {
    problems.push(`packages/${pkg}/tsconfig.json: "lib" must be set and exclude DOM (got ${lib})`);
  }
  for (const field of ["dependencies", "peerDependencies", "devDependencies"]) {
    for (const dep of Object.keys(manifest[field] ?? {})) {
      if (FORBIDDEN_MODULE.test(dep))
        problems.push(`packages/${pkg}/package.json: ${field} has ${dep}`);
    }
  }
  for (const sub of ["src", "test"]) {
    let list;
    try {
      list = [...files(join(dir, sub))];
    } catch {
      continue;
    }
    for (const file of list) {
      const code = stripComments(readFileSync(file, "utf8"));
      const where = relative(root, file);
      for (const m of code.matchAll(IMPORT)) {
        const spec = m[1] ?? m[2] ?? m[3];
        if (spec && FORBIDDEN_MODULE.test(spec)) problems.push(`${where}: imports ${spec}`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(`Layer check failed (${problems.length}):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Layer check passed: ${CORE.join(", ")}`);
