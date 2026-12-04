/**
 * User-facing timings (`pnpm check:timings`): builds the web app for production, serves it from a
 * Torvel server on a scratch copy of the production-line sample (shortened so a run and an
 * experiment finish in seconds), and drives headless Chrome through boot, the 3D tab, a run, a
 * scrub and an experiment. Reads the `torvel:*` performance measures the app records
 * (apps/web/src/lib/timings.ts), takes the median of `--runs` fresh page loads and fails when one
 * is over its budget or slower than baseline.json allows (judge.ts; a ratchet that only goes down).
 *
 * Not part of `pnpm check`: wall-clock timings in a software-rendered browser move with machine
 * load, and the run takes about a minute. Run it after changing boot, loading, Results, 3D or the
 * timeline.
 *
 *   node apps/web/scripts/timings/run.ts [options]
 *     --out <dir>          project copy, build, report.json and screenshots (default a temp dir)
 *     --runs <n>           fresh page loads to take the median of (default 3)
 *     --update-baseline    lower baseline.json entries that got faster
 */
import type { ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MEASURE_PREFIX, TIMING_NAMES, type TimingName } from "../../src/lib/timing-budgets.ts";
import { type Browser, launchChrome, Page } from "../conformance/cdp.ts";
import { spawnUntil, stop } from "../conformance/harness.ts";
import { type Baseline, judge, type Measured, median, ratchet } from "./judge.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const REPO = here("../../../../");
const WEB = here("../../");
const BASELINE = here("./baseline.json");

const { values: opt } = parseArgs({
  options: {
    out: { type: "string" },
    runs: { type: "string", default: "3" },
    "update-baseline": { type: "boolean", default: false },
  },
});
const OUT = opt.out ?? join(tmpdir(), "torvel-timings");
const RUNS = Math.max(1, Number(opt.runs));
const VIEWPORT = { width: 1280, height: 720 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A copy of the production-line sample short enough to run and compare in seconds. */
function scratchProject(): string {
  const dir = join(OUT, "project");
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(REPO, "packages/fixtures/samples/production-line"), dir, { recursive: true });
  const file = join(dir, "project.json");
  const project = JSON.parse(readFileSync(file, "utf8"));
  project.runSettings = {
    ...project.runSettings,
    horizon: { unit: "h", value: 8 },
    warmup: { unit: "h", value: 1 },
    replications: 3,
  };
  writeFileSync(file, `${JSON.stringify(project, null, 2)}\n`);
  return dir;
}

async function build(): Promise<string> {
  const dist = join(OUT, "web-dist");
  const v = spawnUntil(
    join(WEB, "node_modules/.bin/vite"),
    ["build", "--outDir", dist, "--emptyOutDir"],
    { cwd: WEB },
    /built in [\d.]+\s*m?s/,
  );
  await v.match;
  await new Promise((r) => (v.child.exitCode === null ? v.child.once("exit", r) : r(null)));
  return dist;
}

async function startServer(project: string, dist: string) {
  const data = join(OUT, "data");
  const { child, match } = spawnUntil(
    process.execPath,
    [
      join(REPO, "apps/server/bin/torvel-server.js"),
      "--project",
      project,
      "--root",
      OUT,
      "--static",
      dist,
    ],
    { cwd: OUT, env: { TORVEL_DATA_DIR: data } },
    /(\{"port":\d+,"token":"[^"]+"\})/,
  );
  const { port, token } = JSON.parse((await match)[1] ?? "{}") as { port: number; token: string };
  return { child, url: `http://127.0.0.1:${port}/?server=${port}&token=${token}` };
}

const measureOf = (name: TimingName) =>
  `performance.getEntriesByName(${JSON.stringify(MEASURE_PREFIX + name)}).length > 0`;

/** Clicks the first element matching `selector` whose text includes `text`. */
async function clickText(page: Page, selector: string, text: string): Promise<void> {
  await page.waitFor(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.textContent.includes(${JSON.stringify(text)}))`,
  );
  await page.eval(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}));
    el.setAttribute("data-timings-target", "");
  })()`);
  await page.click("[data-timings-target]");
  await page.eval(
    `document.querySelector("[data-timings-target]")?.removeAttribute("data-timings-target")`,
  );
}

const h = (handle: string) => `[data-handle="${handle}"]`;

/** One fresh page load through every timed path; returns each measure in ms. */
async function measureOnce(browser: Browser, url: string, shot: string | null): Promise<Measured> {
  const context = await Page.context(browser.cdp);
  const page = await Page.create(browser.cdp, context, VIEWPORT.width, VIEWPORT.height);
  try {
    await page.navigate(url);
    await page.waitFor(`${measureOf("boot")} && ${measureOf("projectOpen")}`, 30_000);

    await page.click(h("tab:3d"));
    await page.waitFor(measureOf("view3d"), 60_000);
    await page.click(h("tab:process"));

    await page.click(h("toolbar:run.toggle"));
    await page.waitFor(`document.querySelector('${h("toolbar:speed")}')?.offsetParent`, 15_000);
    await page.click(h("toolbar:speed"));
    await clickText(page, '[role="menuitemradio"]', "Max");
    // A radio pick leaves the menu open, and its outside-click guard would eat the next click.
    await page.key("Escape");
    await page.waitFor(measureOf("runResults"), 120_000);

    await page.click(h("dock:strip:ruler"));
    await page.waitFor(measureOf("scrub"), 30_000);

    await page.click(h("tab:experiments"));
    await page.waitFor(`document.querySelector('${h("experiments:run")}')`, 30_000);
    // Run, then Results in the same task: a short experiment can finish before a second click,
    // and the verdict is only timed when Results is showing as it lands.
    await page.eval(
      `document.querySelector('${h("experiments:run")}').click(); document.querySelector('${h("tab:results")}').click()`,
    );
    await page.waitFor(`document.querySelector('${h("tab:results")}[aria-selected="true"]')`);
    await page.waitFor(measureOf("experimentVerdict"), 180_000);

    if (shot !== null) {
      // The dock starts collapsed to its strip: open it, then its Console tab.
      // DOM clicks: a finished-experiment toast can sit over the dock's corner.
      await page.eval(`document.querySelector('${h("dock:toggle")}').click()`);
      await page.waitFor(`document.querySelector('${h("tab:console")}')`);
      await page.eval(`document.querySelector('${h("tab:console")}').click()`);
      await page.waitFor(`document.querySelector('${h("console:timings-toggle")}')`);
      // A DOM click: the dock may still be settling to its open height, which moves the switch.
      await page.eval(`document.querySelector('${h("console:timings-toggle")}').click()`);
      await page.waitFor(`document.querySelector('${h("console:timings")}')`);
      await sleep(300);
      writeFileSync(shot, await page.screenshot());
    }
    const entries = await page.eval<[string, number][]>(
      `performance.getEntriesByType("measure").filter((m) => m.name.startsWith(${JSON.stringify(MEASURE_PREFIX)})).map((m) => [m.name, m.duration])`,
    );
    const out: Partial<Record<TimingName, number>> = {};
    for (const [name, ms] of entries) {
      const key = name.slice(MEASURE_PREFIX.length) as TimingName;
      out[key] ??= Math.round(ms);
    }
    return out;
  } catch (err) {
    writeFileSync(join(OUT, "failure.png"), await page.screenshot().catch(() => Buffer.alloc(0)));
    const seen = await page
      .eval<string[]>(`performance.getEntriesByType("measure").map((m) => m.name)`)
      .catch(() => []);
    throw new Error(`${String(err)}\nmeasured so far: ${seen.join(", ")}; see failure.png`);
  } finally {
    await page.close();
    await Page.disposeContext(browser.cdp, context);
  }
}

async function main(): Promise<number> {
  mkdirSync(OUT, { recursive: true });
  const dist = await build();
  const baseline: Baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
  const browser = await launchChrome();
  const runs: Measured[] = [];
  let server: ChildProcess | null = null;
  try {
    for (let i = 0; i < RUNS; i++) {
      // A fresh project and server each time: no run, experiment or cache carries over.
      const started = await startServer(scratchProject(), dist);
      server = started.child;
      const shot = i === RUNS - 1 ? join(OUT, "timings-console.png") : null;
      runs.push(await measureOnce(browser, started.url, shot));
      await stop(server);
      server = null;
      console.log(`run ${i + 1}/${RUNS}: ${JSON.stringify(runs.at(-1))}`);
    }
  } finally {
    await stop(server);
    await browser.close();
  }
  const measured: Partial<Record<TimingName, number>> = {};
  for (const name of TIMING_NAMES) {
    const m = median(runs.flatMap((r) => (r[name] === undefined ? [] : [r[name]])));
    if (m !== null) measured[name] = Math.round(m);
  }
  const problems = judge(measured, baseline);
  writeFileSync(join(OUT, "report.json"), JSON.stringify({ runs, measured, problems }, null, 2));
  console.table(
    TIMING_NAMES.map((name) => ({ name, ms: measured[name], baseline: baseline[name] ?? null })),
  );
  if (opt["update-baseline"]) {
    writeFileSync(BASELINE, `${JSON.stringify(ratchet(measured, baseline), null, 2)}\n`);
    console.log(`wrote ${BASELINE}`);
  }
  for (const p of problems) console.error(`✗ ${p}`);
  console.log(problems.length === 0 ? "timings within budget" : `${problems.length} problem(s)`);
  console.log(`report: ${join(OUT, "report.json")}`);
  return problems.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
