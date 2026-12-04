// Captures the README media in docs/media from the real app running the production-line sample:
// run-dark.gif and run-light.gif (the Layout view during a run), 3d-dark.png and
// experiments-dark.png (a finished Compare scenarios experiment). Everything runs in real time.
//
// Needs two system tools that are not dependencies: Google Chrome (set CHROME to its binary if it
// is not in the default macOS location) and ffmpeg on PATH. Run with `pnpm gen:readme-media`.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type Theme = "dark" | "light";

const root = fileURLToPath(new URL("..", import.meta.url));
const media = join(root, "docs/media");
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false };
const OUT_WIDTH = 1800; // shown at 900 px in the README, so 2x on high-density screens
const GIF_SECONDS = 11;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

/** A line of output from a child process that matches `pattern`. */
const firstLine = (child: ChildProcess, pattern: RegExp) =>
  new Promise<string>((resolve, reject) => {
    let buf = "";
    child.stdout?.on("data", (d: Buffer) => {
      buf += d.toString();
      const line = buf.split("\n").find((l) => pattern.test(l));
      if (line) resolve(line);
    });
    child.on("exit", (code) => reject(new Error(`${child.spawnargs.join(" ")} exited ${code}`)));
  });

/** The smallest Chrome DevTools Protocol client this script needs: one page. */
class Page {
  private id = 0;
  private readonly pending = new Map<number, (r: Record<string, unknown>) => void>();
  private readonly listeners: ((method: string, params: Record<string, unknown>) => void)[] = [];
  private readonly ws: WebSocket;
  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (m) => {
      const d = JSON.parse(String(m.data));
      if (d.id) this.pending.get(d.id)?.(d.result ?? {});
      else for (const l of this.listeners) l(d.method, d.params);
    });
  }
  static async open(devtoolsPort: number): Promise<Page> {
    const targets = async () => (await fetch(`http://127.0.0.1:${devtoolsPort}/json`)).json();
    let list = null;
    while (!list) list = await targets().catch(() => sleep(250).then(() => null));
    const ws = new WebSocket(
      list.find((t: { type: string }) => t.type === "page").webSocketDebuggerUrl,
    );
    await new Promise((r) => ws.addEventListener("open", r));
    return new Page(ws);
  }
  send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      this.pending.set(++this.id, resolve);
      this.ws.send(JSON.stringify({ id: this.id, method, params }));
    });
  }
  on(listener: (method: string, params: Record<string, unknown>) => void) {
    this.listeners.push(listener);
  }
  async eval<T>(expression: string): Promise<T> {
    const r = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return (r.result as { value: T }).value;
  }
  /** Clicks the button or tab whose accessible name (aria-label, else text) matches. */
  async click(name: string | RegExp, timeoutMs = 30_000) {
    const test = typeof name === "string" ? `n === ${JSON.stringify(name)}` : `${name}.test(n)`;
    const expr = `(() => { const e = [...document.querySelectorAll("button,[role=tab]")].find((b) => { const n = (b.getAttribute("aria-label") || b.textContent).trim(); return ${test}; }); e?.click(); return !!e; })()`;
    for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(250))
      if (await this.eval<boolean>(expr)) return;
    throw new Error(`No button named ${name}`);
  }
  async screenshot(file: string) {
    const { data } = (await this.send("Page.captureScreenshot", { format: "png" })) as {
      data: string;
    };
    writeFileSync(file, Buffer.from(data, "base64"));
  }
  /** Records the page in real time; returns an ffmpeg concat list with each frame's duration. */
  async record(dir: string, seconds: number): Promise<string> {
    const frames: { file: string; t: number }[] = [];
    this.on((method, p) => {
      if (method !== "Page.screencastFrame") return;
      const file = join(dir, `${String(frames.length).padStart(4, "0")}.png`);
      writeFileSync(file, Buffer.from(p.data as string, "base64"));
      frames.push({ file, t: (p.metadata as { timestamp: number }).timestamp });
      void this.send("Page.screencastFrameAck", { sessionId: p.sessionId });
    });
    await this.send("Page.startScreencast", { format: "png" });
    await sleep(seconds * 1000);
    await this.send("Page.stopScreencast");
    const end = frames[0].t + seconds;
    const list = join(dir, "list.txt");
    const lines = frames.map(
      (f, i) => `file '${f.file}'\nduration ${((frames[i + 1]?.t ?? end) - f.t).toFixed(4)}`,
    );
    writeFileSync(list, `${lines.join("\n")}\nfile '${frames.at(-1)?.file}'\n`);
    return list;
  }
}

const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args]);
const toGif = (list: string, out: string) =>
  ffmpeg(
    ...["-f", "concat", "-safe", "0", "-i", list, "-loop", "0", "-vf"],
    `fps=20,scale=${OUT_WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`,
    out,
  );
const toPng = (src: string, out: string) =>
  ffmpeg("-i", src, "-vf", `scale=${OUT_WIDTH}:-1:flags=lanczos`, out);

async function capture(page: Page, url: string, theme: Theme, work: string) {
  await page.send("Emulation.setDeviceMetricsOverride", VIEWPORT);
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: theme }],
  });
  await page.send("Page.navigate", { url });
  await page.click("Layout");
  await sleep(8000); // the floor plan's first paint
  await page.click("Run");
  await sleep(25_000); // past the empty start, so throughput and WIP have history
  const frames = join(work, `frames-${theme}`);
  mkdirSync(frames);
  toGif(await page.record(frames, GIF_SECONDS), join(media, `run-${theme}.gif`));
  await page.click("Stop run");
  if (theme === "light") return;

  await page.click("3D");
  await sleep(4000);
  await page.click("Fit scene");
  await sleep(2000);
  await page.screenshot(join(work, "3d.png"));
  toPng(join(work, "3d.png"), join(media, "3d-dark.png"));

  await page.click("Experiments");
  await page.click(/^Run \d+ replications × \d+ scenarios$/);
  await page.click("Open results", 120_000);
  await page.click("Details");
  await sleep(1500);
  await page.screenshot(join(work, "experiments.png"));
  toPng(join(work, "experiments.png"), join(media, "experiments-dark.png"));
}

const work = mkdtempSync(join(tmpdir(), "torvel-readme-media-"));
const project = join(work, "production-line");
cpSync(join(root, "packages/fixtures/samples/production-line"), project, {
  recursive: true,
  filter: (src) => !src.includes("/runs"),
});
const vitePort = await freePort();
const children: ChildProcess[] = [];
const start = (
  cmd: string,
  args: string[],
  cwd = root,
  stderr: "inherit" | "ignore" = "inherit",
) => {
  const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", stderr] });
  children.push(child);
  return child;
};
try {
  const server = start("node", [
    ...["apps/cli/bin/torvel.js", "serve", "--project", project, "--root", work],
    ...["--allow-origin", `http://localhost:${vitePort}`],
  ]);
  const { port, token } = JSON.parse(await firstLine(server, /"token"/));
  const vite = start(
    "node_modules/.bin/vite",
    ["--port", String(vitePort), "--strictPort"],
    join(root, "apps/web"),
  );
  await firstLine(vite, /localhost:/);
  const url = `http://localhost:${vitePort}/?server=${port}&token=${token}`;
  for (const theme of ["dark", "light"] as const) {
    const devtoolsPort = await freePort();
    const browser = start(chrome, [
      ...["--headless=new", `--remote-debugging-port=${devtoolsPort}`, "--hide-scrollbars"],
      ...[
        `--user-data-dir=${join(work, `chrome-${theme}`)}`,
        "--window-size=1440,900",
        "about:blank",
      ],
    ]);
    await capture(await Page.open(devtoolsPort), url, theme, work);
    browser.kill();
  }
  for (const f of ["run-dark.gif", "run-light.gif", "3d-dark.png", "experiments-dark.png"])
    console.log(`docs/media/${f}  ${(readFileSync(join(media, f)).length / 1024).toFixed(0)} KB`);
  console.log("Look at every frame before committing: no error states, nothing half-loaded.");
} finally {
  await Promise.all(
    children.map((c) => {
      const exited = new Promise((r) => c.once("exit", r));
      c.kill();
      return c.exitCode === null ? exited : null;
    }),
  );
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
