// Captures the README media in docs/media from the real app, in real time, on a copy of the
// production-line sample (nothing is mocked or composited):
//
// - run-dark.gif, run-light.gif: the "Peak demand, Variant B" scenario running in split view
//   (floor plan + 3D) at ×1000. Assembly saturates, the assembly buffer fills, cutting blocks and
//   raw stock piles up while throughput and WIP move in the run strip.
// - agent-dark.gif: an agent connected with its own token proposes a scenario with a third
//   assembly station; the change waits for approval, is accepted, the agent runs an experiment and
//   the app follows it to the Holm-adjusted verdict.
// - 3d-dark.png (the line at the bottleneck) and results-dark.png (the verdict).
//
// "Peak demand, Variant B" is not in the sample; this script adds it to its copy with the real
// scenario.create command (see PEAK below). The agent's calls go to the server's /rpc endpoint
// with an agent token, exactly as `torvel mcp --connect` sends them; the token is revoked after.
//
// Needs two system tools that are not dependencies: Google Chrome (set CHROME to its binary if it
// is not in the default macOS location) and ffmpeg on PATH. Run with `pnpm gen:readme-media`;
// pass clip names (hero, agent) to capture only some.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KEYS, Page, sleep } from "./lib/cdp-page.ts";

type Theme = "dark" | "light";

const root = fileURLToPath(new URL("..", import.meta.url));
const media = join(root, "docs/media");
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const cli = join(root, "apps/cli/bin/torvel.js");
const VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false };
const OUT_WIDTH = 1800; // shown at 900 px in the README, so 2x on high-density screens
const FPS = 25;
const clips = new Set(process.argv.slice(2).length ? process.argv.slice(2) : ["hero", "agent"]);

/** The bottleneck scenario: more demand and a slower part at assembly. */
const PEAK = {
  id: "peak_variant_b",
  name: "Peak demand, Variant B",
  description:
    "Peak season: raw material arrives every 4 minutes on average, and the Variant B part takes 8 to 12 minutes to assemble (mode 10).",
  patches: [
    {
      objectId: "src_raw",
      path: ["interarrival"],
      value: { kind: "exponential", mean: 4, unit: "min" },
    },
    {
      objectId: "proc_assembly",
      path: ["processTime"],
      value: { kind: "triangular", min: 8, mode: 10, max: 12, unit: "min" },
    },
  ],
};
/** What the agent proposes: the same scenario with a third station and a third operator. */
const FIX = {
  id: "peak_three_stations",
  name: "Peak demand, third assembly station",
  description: "Peak demand, Variant B, with a third assembly station and a third operator.",
  patches: [
    { objectId: "proc_assembly", path: ["capacity"], value: 3 },
    { objectId: "pool_operators", path: ["capacity"], value: 3 },
  ],
};
const metric = (objectId: string) => ({
  scope: "object",
  objectId,
  metric: "utilizationCalendar",
});
/** One production day (the two shifts, 06:00 to 22:00) with an hour of warm-up. */
const EXPERIMENT = {
  name: "Third assembly station at peak demand",
  description: "Does a third assembly station raise throughput over one production day?",
  baseline: PEAK.id,
  candidates: [{ id: FIX.id, label: FIX.name, scenario: FIX.id }],
  horizon: { value: 16, unit: "h" },
  warmup: { value: 1, unit: "h" },
  replications: 50,
  objectives: [{ metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" }],
  metrics: [
    { scope: "system", metric: "wipMean" },
    { scope: "entityType", entityTypeId: "part", metric: "cycleTimeMean" },
    metric("proc_cutting"),
    metric("proc_assembly"),
    metric("proc_inspection"),
  ],
};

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

const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args]);
/** One palette per clip, weighted to what changes; no dithering, so flat UI stays flat. */
const toGif = (list: string, out: string) =>
  ffmpeg(
    ...["-f", "concat", "-safe", "0", "-i", list, "-loop", "0", "-vf"],
    `fps=${FPS},scale=${OUT_WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`,
    out,
  );
const toPng = (src: string, out: string) =>
  ffmpeg("-i", src, "-vf", `scale=${OUT_WIDTH}:-1:flags=lanczos`, out);

/** The page's visible text includes `text`. */
const shows = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;

/** The app on the peak scenario in 3D, projects panel hidden, looking down the line. */
async function openLine(page: Page, url: string, theme: Theme) {
  await page.send("Emulation.setDeviceMetricsOverride", VIEWPORT);
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: theme }],
  });
  await page.send("Page.navigate", { url });
  await page.click("Active scenario");
  await page.click(new RegExp(`^${PEAK.name}`));
  await page.press(KEYS.commandK);
  await sleep(400);
  await page.type("Toggle projects panel");
  await sleep(400);
  await page.press(KEYS.enter);
  await sleep(800); // the palette's exit
  // Open each view once first, so none shows its loading placeholder on camera later.
  for (const view of ["Experiments", "Results", "3D"]) {
    await page.click(view);
    await sleep(1000);
  }
  await sleep(2000); // the scene's first paint
  // Orbit so the line runs left to right, then one wheel step closer.
  await page.rightDrag([900, 450], [780, 468], 30, 600);
  await page.wheel(720, 470, -60);
  await page.park();
  await sleep(1500);
}

async function startRun(page: Page) {
  await page.click("Run");
  await page.click(/^Run speed/);
  await page.click("×1000");
  await page.press(KEYS.escape);
  await page.park();
  await sleep(300);
  // The menu hands focus back to its trigger; a person clicking on would not leave a ring there.
  await page.eval("document.activeElement?.blur()");
}

/** The bottleneck forming. A GUI run is 8 model hours (~33 s at ×1000). */
async function hero(page: Page, url: string, theme: Theme, work: string) {
  await openLine(page, url, theme);
  await startRun(page);
  await sleep(11_000); // ~3 model hours in: the buffer is filling
  const frames = join(work, `hero-${theme}`);
  mkdirSync(frames);
  // The camera holds still: the scene hides its labels while the camera moves.
  const list = await page.record(frames, 14, async () => {});
  await page.click("Pause");
  toGif(list, join(media, `run-${theme}.gif`));
  if (theme === "light") return;
  await sleep(1000);
  await page.screenshot(join(work, "3d.png"));
  toPng(join(work, "3d.png"), join(media, "3d-dark.png"));
}

/** Calls a command the way an MCP client connected to the app does. */
async function rpc(port: number, token: string, command: string, input: object) {
  const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ id: 1, command, input }),
  });
  const out = (await res.json()) as { ok: boolean; output?: unknown; error?: unknown };
  if (!out.ok) throw new Error(`${command}: ${JSON.stringify(out.error)}`);
  return out.output as Record<string, unknown>;
}

/** Propose, approve, experiment, verdict. */
async function agentLoop(page: Page, url: string, port: number, agentToken: string, work: string) {
  await openLine(page, url, "dark");
  await startRun(page);
  await sleep(11_000); // the bottleneck is showing; the clip ends before the run does
  const frames = join(work, "agent");
  mkdirSync(frames);
  const list = await page.record(frames, 12, async () => {
    await sleep(1200);
    const { revision } = await rpc(port, agentToken, "project.info", {});
    const proposed = rpc(port, agentToken, "scenario.create", {
      expectedRevision: revision,
      copyFrom: PEAK.id,
      scenario: FIX,
    });
    await page.until(shows("wants to make a change"), "the approval toast");
    await sleep(1600);
    await page.hover("Accept", 900);
    await page.click("Accept");
    await proposed;
    await page.park();
    await sleep(700);
    // The app follows an experiment someone else started.
    await rpc(port, agentToken, "experiment.run", { definition: EXPERIMENT });
    await page.click("Experiments");
    await page.park();
    await page.until(shows("Open results"), "the experiment to finish", 120_000);
    await sleep(1200);
    await page.hover("Open results", 600);
    await page.click("Open results");
    await page.park();
    await sleep(4500);
  });
  await page.click("Pause");
  toGif(list, join(media, "agent-dark.gif"));
  await page.screenshot(join(work, "results.png"));
  toPng(join(work, "results.png"), join(media, "results-dark.png"));
}

const work = mkdtempSync(join(tmpdir(), "torvel-readme-media-"));
const project = join(work, "production-line");
cpSync(join(root, "packages/fixtures/samples/production-line"), project, {
  recursive: true,
  filter: (src) => !src.includes("/runs"),
});
execFileSync("node", [
  ...[cli, "scenario.create", "--project", project, "--save"],
  ...["--input", JSON.stringify({ scenario: PEAK })],
]);
// A build of its own: a dev server would hot-reload mid-capture when someone edits apps/web.
execFileSync(
  "pnpm",
  ["run", "build", "--outDir", join(work, "web"), "--emptyOutDir", "--logLevel", "error"],
  { cwd: join(root, "apps/web"), stdio: ["ignore", "ignore", "inherit"] },
);
const children: ChildProcess[] = [];
const start = (cmd: string, args: string[], stderr: "inherit" | "ignore" = "inherit") => {
  const child = spawn(cmd, args, { cwd: root, stdio: ["ignore", "pipe", stderr] });
  children.push(child);
  return child;
};
let revoke = async () => {};
let done = false;
try {
  const server = start("node", [
    ...[cli, "serve", "--project", project, "--root", work, "--static", join(work, "web")],
  ]);
  const { port, token } = JSON.parse(await firstLine(server, /"token"/));
  const url = `http://127.0.0.1:${port}/?server=${port}&token=${token}`;
  const browse = async (name: string, capture: (page: Page) => Promise<void>) => {
    const devtoolsPort = await freePort();
    const browser = start(
      chrome,
      [
        ...["--headless=new", `--remote-debugging-port=${devtoolsPort}`, "--hide-scrollbars"],
        ...[`--user-data-dir=${join(work, `chrome-${name}`)}`, "--window-size=1440,900"],
        "about:blank",
      ],
      "ignore",
    );
    const page = await Page.open(devtoolsPort);
    try {
      await capture(page);
    } catch (err) {
      const shot = join(tmpdir(), `torvel-readme-media-${name}-failure.png`);
      await page.screenshot(shot);
      console.error(`The ${name} capture failed; the page at that moment: ${shot}`);
      throw err;
    }
    browser.kill();
  };
  if (clips.has("hero"))
    for (const theme of ["dark", "light"] as const)
      await browse(theme, (page) => hero(page, url, theme, work));
  if (clips.has("agent")) {
    const agent = await rpc(port, token, "agent.create_token", {
      name: "my-agent",
      scopes: ["read", "write", "run"],
    });
    revoke = async () => void (await rpc(port, token, "agent.revoke_token", { name: "my-agent" }));
    await browse("agent", (page) => agentLoop(page, url, port, String(agent.token), work));
    await revoke();
    revoke = async () => {};
  }
  const made = [
    "run-dark.gif",
    "run-light.gif",
    "agent-dark.gif",
    "3d-dark.png",
    "results-dark.png",
  ];
  for (const f of made.filter((f) => existsSync(join(media, f))))
    console.log(`docs/media/${f}  ${(statSync(join(media, f)).size / 1024).toFixed(0)} KB`);
  console.log("Look at every frame before committing: no error states, nothing half-loaded.");
  done = true;
} finally {
  await revoke().catch(() => {});
  await Promise.all(
    children.map((c) => {
      const exited = new Promise((r) => c.once("exit", r));
      c.kill();
      return c.exitCode === null ? exited : null;
    }),
  );
  if (done) rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  else console.error(`Kept the working folder for a look: ${work}`);
}
