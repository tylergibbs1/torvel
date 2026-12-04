/**
 * Design conformance scan (`pnpm check:conformance`): renders every scenario in scenarios.ts in
 * both themes in headless Chrome, checks each visible element's computed styles against the
 * token set (packages/ui/scripts/conformance) and fails when any rule's count rises above
 * baseline.json (a ratchet: counts may only go down).
 *
 *   node apps/web/scripts/conformance/run.ts [options]
 *     --out <dir>          report.json and screenshots (default $CONFORMANCE_OUT or a temp dir)
 *     --url <url>          use a running Vite dev server instead of starting one
 *     --only <text>        only scenarios whose id contains <text> (never ratchets)
 *     --concurrency <n>    pages rendered at once (default 4)
 *     --update-baseline    write today's counts to baseline.json
 *     --write-doc          write the summary to docs/audits/conformance.md
 */
import { type ChildProcess, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  type CollectOptions,
  collectSamples,
} from "../../../../packages/ui/scripts/conformance/collect.ts";
import {
  type Baseline,
  buildReport,
  type LocatedFinding,
  ratchet,
  renderMarkdown,
  type ScenarioResult,
} from "../../../../packages/ui/scripts/conformance/report.ts";
import { checkSample } from "../../../../packages/ui/scripts/conformance/rules.ts";
import type { ElementSample } from "../../../../packages/ui/scripts/conformance/sample.ts";
import {
  buildTokenSet,
  type TokenSet,
} from "../../../../packages/ui/scripts/conformance/token-set.ts";
import { type Browser, launchChrome, type Modifier, Page } from "./cdp.ts";
import {
  type LayoutCheck,
  SCENARIOS,
  type Scenario,
  type Step,
  type StepModifier,
  VIEWPORTS,
} from "./scenarios.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const REPO = here("../../../../");
const WEB = here("../../");
const BASELINE = here("./baseline.json");
const DOC = join(REPO, "docs/audits/conformance.md");

const { values: opt } = parseArgs({
  options: {
    out: { type: "string" },
    url: { type: "string" },
    only: { type: "string" },
    concurrency: { type: "string", default: "4" },
    "update-baseline": { type: "boolean", default: false },
    "write-doc": { type: "boolean", default: false },
  },
});

const OUT = opt.out ?? process.env.CONFORMANCE_OUT ?? join(tmpdir(), "torvel-conformance");
const SHOTS = join(OUT, "shots");
const RUN_SELECTOR = [
  '[data-handle="toolbar:run.toggle"]',
  '[data-handle="experiments:run"]',
  '[data-handle="kit:run"]',
  "[data-run-role]",
].join(",");
const COLLECT: CollectOptions = { runSelector: RUN_SELECTOR, maxElements: 6000 };
/** Motion off, so computed styles are end states rather than mid-transition frames. */
const NO_MOTION =
  "*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-duration:0s!important;animation-delay:0s!important;caret-color:transparent!important}";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/** Spawns `cmd` and resolves with the first stdout match of `ready`. */
function spawnUntil(
  cmd: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv },
  ready: RegExp,
) {
  const child = spawn(cmd, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let buf = "";
  const match = new Promise<RegExpExecArray>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${cmd} not ready in 60 s:\n${buf.slice(-2000)}`)),
      60_000,
    );
    const onData = (d: Buffer) => {
      buf += d.toString();
      const m = ready.exec(buf);
      if (m) {
        clearTimeout(timer);
        resolve(m);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", (code) => reject(new Error(`${cmd} exited (${code}):\n${buf.slice(-2000)}`)));
  });
  return { child, match, tail: () => buf.slice(-1500) };
}

const stop = async (child: ChildProcess | null) => {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise((r) => child.once("exit", r));
};

interface Server {
  readonly port: number;
  readonly token: string;
}

async function startScratchServer(
  origin: string,
): Promise<{ server: Server; child: ChildProcess; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "torvel-conformance-server-"));
  const project = join(dir, "production-line");
  cpSync(join(REPO, "packages/fixtures/samples/production-line"), project, { recursive: true });
  const { child, match } = spawnUntil(
    process.execPath,
    [
      join(REPO, "apps/server/bin/torvel-server.js"),
      "--project",
      project,
      "--root",
      dir,
      "--allow-origin",
      origin,
    ],
    { cwd: dir, env: { TORVEL_DATA_DIR: join(dir, "data") } },
    /(\{"port":\d+,"token":"[^"]+"\})/,
  );
  const m = await match;
  const server = JSON.parse(m[1] ?? "{}") as Server;
  return { server, child, dir };
}

interface Render {
  readonly scenario: Scenario;
  readonly theme: "dark" | "light";
  readonly viewport: { readonly width: number; readonly height: number };
}

/** Set when the scan's own dev server exits; later renders fail fast with this reason. */
let devServerDied: string | null = null;
/** True once the scan itself is shutting its processes down. */
let stopping = false;

/** One scenario's layout checks, measured in the page. */
interface Measured {
  readonly key: string;
  readonly check: LayoutCheck;
  readonly left: number | null;
  readonly problems: readonly string[];
}
const measured: Measured[] = [];

/** Runs in the page: where each check's target is, and what about it breaks the check. */
function measureChecks(checks: readonly LayoutCheck[]) {
  return checks.map((check) => {
    const el = document.querySelector(check.target);
    if (!el) return { check, left: null, problems: [`${check.target} not found`] };
    const rect = el.getBoundingClientRect();
    const problems: string[] = [];
    if (check.kind === "fitsViewport") {
      if (rect.top < -0.5 || rect.left < -0.5) problems.push("starts outside the window");
      if (rect.bottom > innerHeight + 0.5 || rect.right > innerWidth + 0.5)
        problems.push(`ends outside the window (${Math.round(rect.bottom)} > ${innerHeight})`);
      for (const node of [el, ...el.querySelectorAll("*")]) {
        const style = getComputedStyle(node);
        const scrolls = style.overflowY === "auto" || style.overflowY === "scroll";
        // clientHeight 1 is a visually hidden (sr-only) label, clipped on purpose.
        if (!scrolls && node.scrollHeight > node.clientHeight + 1 && node.clientHeight > 1) {
          const clipped = node === el || style.overflowY === "hidden" || style.overflowY === "clip";
          if (clipped) {
            problems.push(`clips ${node.scrollHeight - node.clientHeight}px with no scroller`);
            break;
          }
        }
      }
    }
    return { check, left: rect.left, problems };
  });
}

/** Layout failures across all renders: per-render problems, then sameLeft groups that moved. */
function layoutFailures(all: readonly Measured[]): string[] {
  const out = all.flatMap((m) => m.problems.map((p) => `${m.key} ${m.check.target}: ${p}`));
  const groups = new Map<string, Measured[]>();
  for (const m of all) {
    if (m.check.kind !== "sameLeft" || m.left === null) continue;
    const [, theme, size] = m.key.split("@");
    const k = `${m.check.group}@${theme}@${size}`;
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  for (const [k, ms] of groups) {
    const lefts = ms.map((m) => m.left ?? 0);
    if (Math.max(...lefts) - Math.min(...lefts) > 0.5)
      out.push(`${k} moved: ${ms.map((m) => `${m.key.split("@")[0]} x ${m.left}`).join(", ")}`);
  }
  return out;
}

const keyOf = (r: Render) => `${r.scenario.id}@${r.theme}@${r.viewport.width}x${r.viewport.height}`;

function expand(scenarios: readonly Scenario[]): Render[] {
  return scenarios.flatMap((scenario) =>
    (["dark", "light"] as const).flatMap((theme) => [
      { scenario, theme, viewport: VIEWPORTS.default },
      ...(scenario.layout ? [{ scenario, theme, viewport: VIEWPORTS.narrow }] : []),
    ]),
  );
}

const mods = (list: readonly StepModifier[] = []): Modifier[] =>
  list.map((m) => (m === "Mod" ? (process.platform === "darwin" ? "Meta" : "Control") : m));

async function runStep(page: Page, step: Step): Promise<void> {
  switch (step.do) {
    case "click":
      await page.click(step.target, mods(step.mods));
      break;
    case "hover":
      await page.hover(step.target);
      break;
    case "press":
      await page.press(step.target);
      break;
    case "focus":
      await page.focus(step.target);
      break;
    case "key":
      await page.key(step.key, mods(step.mods));
      break;
    case "type":
      await page.type(step.text);
      break;
    case "wait":
      await sleep(step.ms);
      return;
    case "waitFor":
      await page.waitFor(`document.querySelector(${JSON.stringify(step.target)})`);
      return;
  }
  await sleep(250);
}

function urlFor(r: Render, base: string, server: Server | null): string {
  const s = r.scenario.source;
  if (s.kind === "kit") return `${base}/kit-states.html?fixture=${s.fixture}&theme=${r.theme}`;
  if (s.backend === "sample") return `${base}/?sample`;
  if (s.backend === "offline") return `${base}/?server=9&token=${"x".repeat(43)}`;
  if (!server) throw new Error("scratch server not started");
  return `${base}/?server=${server.port}&token=${server.token}`;
}

function initScript(r: Render): string {
  const s = r.scenario.source;
  const ui =
    s.kind === "app"
      ? { theme: r.theme, keymap: "torvel", tab: s.tab ?? "process", dockTab: s.dockTab ?? "run" }
      : null;
  return `(() => {
    try {
      localStorage.clear();
      ${ui ? `localStorage.setItem("torvel.workspace.ui", ${JSON.stringify(JSON.stringify({ state: ui, version: 2 }))});` : ""}
    } catch {}
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.createElement("style");
      s.textContent = ${JSON.stringify(NO_MOTION)};
      document.head.append(s);
    });
  })();`;
}

/**
 * Screenshots one page at a time: a capture waits for a frame, and a page that is not frontmost
 * may not produce one. A failed capture loses the picture, not the findings already measured.
 */
let captureQueue: Promise<unknown> = Promise.resolve();
function capture(page: Page): Promise<Buffer | null> {
  const next = captureQueue.then(() =>
    page.screenshot().catch((e) => {
      console.warn(`screenshot failed: ${e instanceof Error ? e.message : e}`);
      return null;
    }),
  );
  captureQueue = next;
  return next;
}

async function renderOne(
  browser: Browser,
  context: string,
  r: Render,
  base: string,
  server: Server | null,
  tokens: Record<"dark" | "light", TokenSet>,
): Promise<ScenarioResult> {
  const started = Date.now();
  const key = keyOf(r);
  const page = await Page.create(browser.cdp, context, r.viewport.width, r.viewport.height);
  const result = (fields: Partial<ScenarioResult>): ScenarioResult => ({
    key,
    id: r.scenario.id,
    surface: r.scenario.surface,
    state: r.scenario.state,
    theme: r.theme,
    viewport: r.viewport,
    screenshot: null,
    elements: 0,
    findings: [],
    error: null,
    ms: Date.now() - started,
    ...fields,
  });
  try {
    if (devServerDied) throw new Error(devServerDied.split("\n")[0]);
    await page.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: "reduce" },
        { name: "prefers-color-scheme", value: r.theme },
      ],
    });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript(r) });
    await page.navigate(urlFor(r, base, server));
    const s = r.scenario.source;
    if (s.kind === "kit") await page.waitFor("document.querySelector('[data-ready]')");
    else if (s.backend === "offline") {
      await page.waitFor("document.getElementById('root')?.childElementCount > 0");
      await sleep(2500);
    } else await page.waitFor(`document.querySelector('[data-handle="toolbar"]')`, 30_000);
    await page.eval("document.fonts.ready.then(() => true)");
    await sleep(s.kind === "kit" ? 150 : 600);
    for (const step of r.scenario.steps ?? []) await runStep(page, step);
    await page.eval(
      "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))",
    );
    await sleep(200);
    const samples = await page.eval<ElementSample[]>(
      `(${collectSamples.toString()})(${JSON.stringify(COLLECT)})`,
    );
    const findings: LocatedFinding[] = samples.flatMap((sample) =>
      checkSample(sample, tokens[sample.theme]).map((f) => ({
        ...f,
        selector: sample.selector,
        text: sample.text,
      })),
    );
    if (r.scenario.checks?.length) {
      const results = await page.eval<Omit<Measured, "key">[]>(
        `(${measureChecks.toString()})(${JSON.stringify(r.scenario.checks)})`,
      );
      for (const m of results) measured.push({ key, ...m });
    }
    const shot = join(SHOTS, `${key.replaceAll("@", "_")}.png`);
    const png = await capture(page);
    if (png) writeFileSync(shot, png);
    return result({
      screenshot: png ? shot : null,
      elements: samples.length,
      findings,
      ms: Date.now() - started,
    });
  } catch (e) {
    const shot = join(SHOTS, `${key.replaceAll("@", "_")}.error.png`);
    const png = await capture(page);
    if (png) writeFileSync(shot, png);
    // What the page itself says (an error boundary, the boot screen) usually names the cause.
    const visible = await page
      .eval<string>("document.body?.innerText.replace(/\\s+/g, ' ').trim().slice(0, 160) ?? ''")
      .catch(() => "");
    const message = e instanceof Error ? (e.message.split("\n")[0] ?? "error") : String(e);
    return result({
      error: visible ? `${message} (page shows: ${visible})` : message,
      screenshot: png ? shot : null,
    });
  } finally {
    await page.close();
  }
}

/** Runs `fn` over `items` on `n` workers; each call is told which worker runs it. */
async function pool<T, R>(
  items: readonly T[],
  n: number,
  fn: (item: T, worker: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, n) }, async (_, worker) => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i] as T, worker);
      }
    }),
  );
  return out;
}

async function main(): Promise<number> {
  const t0 = Date.now();
  const scenarios = opt.only ? SCENARIOS.filter((s) => s.id.includes(opt.only ?? "")) : SCENARIOS;
  const renders = expand(scenarios);
  rmSync(SHOTS, { recursive: true, force: true });
  mkdirSync(SHOTS, { recursive: true });

  const designMd = readFileSync(join(REPO, "docs/DESIGN.md"), "utf8");
  const tokens = { dark: buildTokenSet("dark", designMd), light: buildTokenSet("light", designMd) };

  let vite: ChildProcess | null = null;
  let scratch: { child: ChildProcess; dir: string } | null = null;
  let browser: Browser | null = null;
  try {
    let base = opt.url?.replace(/\/$/, "");
    if (!base) {
      const port = await freePort();
      const v = spawnUntil(
        join(WEB, "node_modules/.bin/vite"),
        [
          "--config",
          here("./vite.config.ts"),
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
          "--strictPort",
          "--bypass-lock",
        ],
        { cwd: WEB },
        /Local:\s+(http:\/\/127\.0\.0\.1:\d+)/,
      );
      vite = v.child;
      base = (await v.match)[1] ?? `http://127.0.0.1:${port}`;
      // A dev server that dies mid-scan would turn every later render into a 30 s timeout.
      v.child.once("exit", (code) => {
        if (stopping) return;
        devServerDied = `the scan's Vite dev server exited (${code}); its last output:\n${v.tail()}`;
        console.error(devServerDied);
      });
    }
    let server: Server | null = null;
    if (
      renders.some(
        (r) => r.scenario.source.kind === "app" && r.scenario.source.backend === "server",
      )
    ) {
      const s = await startScratchServer(base);
      scratch = s;
      server = s.server;
    }
    browser = await launchChrome();
    const b = browser;
    // Warm Vite's dependency optimiser so the first measured page is not a cold reload.
    {
      const warmContext = await Page.context(b.cdp);
      const warm = await Page.create(b.cdp, warmContext, 1280, 720);
      await warm.navigate(`${base}/?sample`);
      await warm
        .waitFor(`document.querySelector('[data-handle="toolbar"]')`, 60_000)
        .catch(() => {});
      await warm.navigate(`${base}/kit-states.html?fixture=button`);
      await warm.waitFor("document.querySelector('[data-ready]')", 60_000).catch(() => {});
      await warm.close();
      await Page.disposeContext(b.cdp, warmContext);
    }
    let done = 0;
    const workers = Math.max(1, Number(opt.concurrency));
    const contexts = await Promise.all(Array.from({ length: workers }, () => Page.context(b.cdp)));
    const first = await pool(renders, workers, async (r, worker) => {
      const res = await renderOne(b, contexts[worker] ?? "", r, base ?? "", server, tokens);
      done++;
      process.stdout.write(
        `[${String(done).padStart(3)}/${renders.length}] ${res.key} ${res.error ? `UNREACHABLE: ${res.error}` : `${res.findings.length} findings`}\n`,
      );
      return res;
    });
    // One more try for renders that failed: a file another agent is halfway through editing can
    // break a page for a moment. A second failure is real and fails the check.
    const retry = renders.filter((_, i) => first[i]?.error !== null);
    if (retry.length > 0) console.log(`retrying ${retry.length} unreachable renders`);
    const again = await pool(retry, workers, (r, worker) =>
      renderOne(b, contexts[worker] ?? "", r, base ?? "", server, tokens),
    );
    const results = first.map((res) => again.find((a) => a.key === res.key) ?? res);

    const report = buildReport(results);
    writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 1)}\n`);
    const seconds = (Date.now() - t0) / 1000;
    const baseline: Baseline | null = existsSync(BASELINE)
      ? (JSON.parse(readFileSync(BASELINE, "utf8")) as Baseline)
      : null;
    if (opt["write-doc"])
      writeFileSync(
        DOC,
        renderMarkdown(report, {
          baseline,
          reportPath: join(OUT, "report.json"),
          shotsDir: SHOTS,
          seconds,
        }),
      );

    const unreachable = results.filter((r) => r.error !== null);
    console.log(
      `\n${results.length} renders of ${scenarios.length} scenarios in ${seconds.toFixed(1)} s; report: ${join(OUT, "report.json")}`,
    );
    console.table(report.counts);
    const layout = layoutFailures(measured);
    if (layout.length > 0) {
      console.error(`${layout.length} layout checks failed:`);
      for (const f of layout) console.error(`  ${f}`);
      return 1;
    }
    if (unreachable.length > 0) {
      console.error(
        `${unreachable.length} renders could not reach their state (fix the scenario or the handle):`,
      );
      for (const u of unreachable) console.error(`  ${u.key}: ${u.error}`);
      return 1;
    }
    if (opt.only) return 0;
    if (opt["update-baseline"]) {
      const next: Baseline = { scenarios: results.length, counts: report.counts };
      writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
      console.log(`baseline written: ${BASELINE}`);
      return 0;
    }
    if (!baseline) {
      console.error("No baseline.json yet: run with --update-baseline.");
      return 1;
    }
    if (baseline.scenarios !== results.length)
      console.warn(
        `The catalogue has ${results.length} renders, the baseline ${baseline.scenarios}: refresh it with --update-baseline.`,
      );
    const verdict = ratchet(report.counts, baseline);
    for (const d of verdict.decreased)
      console.log(`  ${d.rule}: ${d.was} → ${d.now} (lower: lock it in with --update-baseline)`);
    if (!verdict.ok) {
      console.error("Conformance got worse:");
      for (const i of verdict.increased) console.error(`  ${i.rule}: ${i.was} → ${i.now}`);
      return 1;
    }
    console.log("Conformance holds the baseline.");
    return 0;
  } finally {
    // Each step runs even if an earlier one fails, so no server or browser outlives the scan.
    stopping = true;
    const quietly = (p: Promise<unknown> | undefined) =>
      p?.catch((e) => console.warn(`cleanup: ${e}`));
    await quietly(browser?.close());
    await quietly(stop(vite));
    if (scratch) {
      await quietly(stop(scratch.child));
      rmSync(scratch.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
}

process.exitCode = await main();
