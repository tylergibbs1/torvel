// Builds the torvel CLI as one executable file (a Node single executable application):
//   node scripts/build-binary.ts            → dist/bin/torvel (torvel.exe on Windows)
//   node scripts/build-binary.ts --bundle   → dist/bin/torvel.cjs only (runs with `node`)
// The executable is this machine's own `node` with the bundle injected, so build on each
// platform you ship for. TORVEL_COMMIT overrides the commit it reports (no git in a container
// build). Nothing is published.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { commitDefine } from "@torvel/commands/build-info";
import { build } from "esbuild";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** The fuse Node checks for an injected application; fixed by Node's single-executable support. */
const SEA_FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  // CommonJS has no import.meta: module-relative URLs resolve beside the executable instead.
  define: { "import.meta.url": "__torvel_import_meta_url" },
  banner: {
    js: 'var __torvel_import_meta_url = require("node:url").pathToFileURL(process.execPath).href;',
  },
  logLevel: "warning",
} as const;

/** Bundles the CLI, with the worker-thread script inlined, into `outDir/torvel.cjs`. */
export async function bundleCli(outDir: string): Promise<string> {
  const worker = await build({
    ...common,
    entryPoints: [here("../../../packages/experiments/src/thread/worker.ts")],
    write: false,
  });
  const workerSource = worker.outputFiles[0]?.text;
  if (workerSource === undefined) throw new Error("esbuild produced no worker bundle");
  const outfile = join(outDir, "torvel.cjs");
  await build({
    ...common,
    entryPoints: [here("../src/main.ts")],
    outfile,
    define: {
      ...common.define,
      ...(process.env.TORVEL_COMMIT
        ? { __TORVEL_COMMIT__: JSON.stringify(process.env.TORVEL_COMMIT) }
        : commitDefine()),
      __TORVEL_WORKER_SOURCE__: JSON.stringify(workerSource),
    },
  });
  return outfile;
}

/** Injects `bundle` into a copy of this `node`, giving one executable at `outDir/torvel`. */
export function makeExecutable(bundle: string, outDir: string): string {
  const exe = join(outDir, process.platform === "win32" ? "torvel.exe" : "torvel");
  const blob = join(outDir, "torvel.blob");
  const config = join(outDir, "sea-config.json");
  writeFileSync(
    config,
    JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true }),
  );
  execFileSync(process.execPath, ["--experimental-sea-config", config], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  copyFileSync(process.execPath, exe);
  const mac = process.platform === "darwin";
  if (mac) execFileSync("codesign", ["--remove-signature", exe]);
  const postject = createRequire(import.meta.url).resolve("postject/dist/cli.js");
  execFileSync(
    process.execPath,
    [
      postject,
      exe,
      "NODE_SEA_BLOB",
      blob,
      "--sentinel-fuse",
      SEA_FUSE,
      ...(mac ? ["--macho-segment-name", "NODE_SEA"] : []),
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  // Ad-hoc signature so macOS runs it; sign with a real identity before distributing.
  if (mac) execFileSync("codesign", ["--sign", "-", exe]);
  rmSync(blob);
  rmSync(config);
  return exe;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outDir = here("../dist/bin");
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const bundle = await bundleCli(outDir);
  const out = process.argv.includes("--bundle") ? bundle : makeExecutable(bundle, outDir);
  process.stdout.write(`${out}\n`);
}
