// Bundles the Electron main process and preload (and, with --prod, the local
// server and the web app) into dist/. Run with `node scripts/build.ts [--prod]`.
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { commitDefine } from "@torvel/commands/build-info";
import { build } from "esbuild";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const prod = process.argv.includes("--prod");
// system.version reports the commit a bundle was built from.
const define = commitDefine();

rmSync(here("../dist"), { recursive: true, force: true });

await build({
  entryPoints: [here("../src/main.ts")],
  outfile: here("../dist/main.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["electron"],
  sourcemap: !prod,
  define,
  // ESM bundles of CommonJS dependencies need a require().
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: "warning",
});

// Sandboxed preloads run as one plain CommonJS script that may only require("electron").
await build({
  entryPoints: [here("../src/preload.ts")],
  outfile: here("../dist/preload.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "chrome140",
  external: ["electron"],
  logLevel: "warning",
});

if (prod) {
  // The server runs under Electron's own Node (ELECTRON_RUN_AS_NODE). Its worker
  // threads load "./worker.ts" next to the entry, so the worker bundle keeps that name.
  const server = {
    bundle: true,
    platform: "node" as const,
    format: "esm" as const,
    target: "node24",
    define,
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    logLevel: "warning" as const,
  };
  await build({
    ...server,
    entryPoints: [here("../../server/src/main.ts")],
    outfile: here("../dist/server/main.mjs"),
  });
  await build({
    ...server,
    entryPoints: [here("../../../packages/experiments/src/thread/worker.ts")],
    outfile: here("../dist/server/worker.ts"),
    loader: { ".ts": "ts" },
    outExtension: { ".js": ".ts" },
  });
  execFileSync("pnpm", ["--filter", "@torvel/web", "build"], { stdio: "inherit" });
}
