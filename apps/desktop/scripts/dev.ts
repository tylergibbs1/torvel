// `pnpm --filter @unbuilt/desktop dev`: Vite for apps/web on 127.0.0.1, the
// main/preload bundles, then Electron pointed at Vite. Quitting Electron stops Vite.
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { createServer } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

execFileSync(process.execPath, [here("./build.ts")], { stdio: "inherit" });

const web = here("../../web");
const vite = await createServer({
  root: web,
  configFile: `${web}/vite.config.ts`,
  server: {
    host: "127.0.0.1",
    port: Number(process.env.UNBUILT_VITE_PORT ?? 5188),
    strictPort: false,
  },
});
await vite.listen();
const url = vite.resolvedUrls?.local[0];
if (url === undefined) throw new Error("Vite did not report a local URL");
process.stdout.write(`apps/web on ${url}\n`);

const electron = spawn(String(electronPath), [here("..")], {
  stdio: "inherit",
  env: { ...process.env, UNBUILT_RENDERER_URL: url },
});
const shutdown = async (code: number | null) => {
  await vite.close();
  process.exit(code ?? 0);
};
electron.on("exit", (code) => void shutdown(code));
process.on("SIGINT", () => electron.kill("SIGTERM"));
process.on("SIGTERM", () => electron.kill("SIGTERM"));
