/**
 * Layout-stability scan (`pnpm check:layout-shift`): replays every action in actions.ts in
 * headless Chrome and records what moved (Layout Instability entries plus a per-frame watch of
 * the chrome), then holds every loading state on screen and compares its skeleton with the view
 * that replaces it. Fails when an action moves something the user did not move, or a skeleton
 * matches its view worse than baseline.json allows (a ratchet: it may only get better).
 *
 *   node apps/web/scripts/layout-shift/run.ts [options]
 *     --out <dir>          report.json and screenshots (default $LAYOUT_SHIFT_OUT or a temp dir)
 *     --only <text>        only actions and loading states whose id contains <text>
 *     --concurrency <n>    pages at once (default 3)
 *     --update-baseline    write today's numbers to baseline.json
 */
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type Browser, launchChrome, type Modifier, Page } from "../conformance/cdp.ts";
import { type Server, startScratchServer, startVite, stop } from "../conformance/harness.ts";
import {
  ACTIONS,
  type Action,
  type Backend,
  LOADING,
  type LoadingState,
  type Step,
  TRACK,
} from "./actions.ts";
import {
  type ActionVerdict,
  type Baseline,
  compareStructure,
  judgeAction,
  type LoadingVerdict,
  ratchet,
} from "./judge.ts";
import {
  arm,
  type Box,
  boxes,
  hold,
  install,
  markInput,
  offline,
  outline,
  type Recording,
  structure,
  take,
} from "./probe.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const BASELINE = here("./baseline.json");

const { values: opt } = parseArgs({
  options: {
    out: { type: "string" },
    only: { type: "string" },
    concurrency: { type: "string", default: "3" },
    "update-baseline": { type: "boolean", default: false },
  },
});
const OUT = opt.out ?? process.env.LAYOUT_SHIFT_OUT ?? join(tmpdir(), "torvel-layout-shift");
const VIEWPORT = { width: 1280, height: 720 };
/** Motion off: the scan measures where things end up, not how they travel there. */
const NO_MOTION =
  "*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-duration:0s!important;animation-delay:0s!important}";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const call = (fn: (...a: never[]) => unknown, ...args: unknown[]) =>
  `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(",")})`;

interface Ctx {
  readonly browser: Browser;
  readonly context: string;
  readonly base: string;
  readonly server: Server | null;
}

function url(ctx: Ctx, backend: Backend): string {
  if (backend === "sample") return `${ctx.base}/?sample`;
  if (!ctx.server) throw new Error("scratch server not started");
  return `${ctx.base}/?server=${ctx.server.port}&token=${ctx.server.token}`;
}

async function rpc(server: Server, token: string, command: string, input: unknown) {
  const res = await fetch(`http://127.0.0.1:${server.port}/rpc`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ id: 1, command, input }),
  });
  const body = (await res.json()) as { ok: boolean; output?: unknown; error?: unknown };
  if (!body.ok) throw new Error(`${command}: ${JSON.stringify(body.error)}`);
  return body.output as Record<string, unknown>;
}

/** The scan's agent: one approval-gated token, revoked when the scan ends. */
let agentToken: string | null = null;
let renames = 0;
async function agentChange(server: Server) {
  agentToken ??= (
    (await rpc(server, server.token, "agent.create_token", {
      name: "layout-scan",
      scopes: ["read", "write"],
      requireApproval: ["write"],
    })) as { token: string }
  ).token;
  const info = (await rpc(server, server.token, "project.info", {})) as { revision: number };
  // Not awaited: the call waits for the user's decision.
  void rpc(server, agentToken, "model.apply", {
    expectedRevision: info.revision,
    ops: [{ op: "update_object", id: "proc_cutting", changes: { name: `Cutting ${++renames}` } }],
  }).catch(() => {});
}

const mods = (list: readonly string[] = []): Modifier[] =>
  list.map((m) =>
    m === "Mod" ? (process.platform === "darwin" ? "Meta" : "Control") : m,
  ) as Modifier[];

async function runStep(page: Page, ctx: Ctx, step: Step, measured: boolean): Promise<void> {
  const input = () => (measured ? page.eval(call(markInput)) : Promise.resolve());
  switch (step.do) {
    case "click":
      await input();
      await page.click(step.target, mods(step.mods));
      break;
    case "hover":
      await input();
      await page.hover(step.target);
      break;
    case "press":
      await input();
      await page.press(step.target);
      break;
    case "focus":
      await input();
      await page.focus(step.target);
      break;
    case "key":
      await input();
      await page.key(step.key, mods(step.mods));
      break;
    case "type":
      await input();
      await page.type(step.text);
      break;
    case "wait":
      await sleep(step.ms);
      return;
    case "waitFor":
      await page.waitFor(`document.querySelector(${JSON.stringify(step.target)})`);
      return;
    case "agentChange":
      if (!ctx.server) throw new Error("agentChange needs the server backend");
      await agentChange(ctx.server);
      break;
    case "agentHistory":
      // Requests the user turned down: rows in the agent feed, whatever ran before.
      if (!ctx.server) throw new Error("agentHistory needs the server backend");
      for (let i = 0; i < 6; i++) {
        await agentChange(ctx.server);
        await sleep(300);
        await clearApprovals(ctx.server);
      }
      break;
    case "hold":
      await page.eval(call(hold, step.commands, true));
      return;
    case "release":
      await page.eval(call(hold, step.commands, false));
      break;
    case "offline":
      await page.eval(call(offline, step.on));
      break;
    case "resize":
      // A window resize is the user's own move, as a drag of its edge would be.
      await input();
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: step.width,
        height: step.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      break;
  }
  await sleep(250);
}

async function open(ctx: Ctx, backend: Backend, before?: (page: Page) => Promise<void>) {
  const page = await Page.create(ctx.browser.cdp, ctx.context, VIEWPORT.width, VIEWPORT.height);
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-reduced-motion", value: "reduce" },
      { name: "prefers-color-scheme", value: "dark" },
    ],
  });
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      try { localStorage.clear(); } catch {}
      ${call(install, TRACK)};
      document.addEventListener("DOMContentLoaded", () => {
        const s = document.createElement("style");
        s.textContent = ${JSON.stringify(NO_MOTION)};
        document.head.append(s);
      });
    })();`,
  });
  await before?.(page);
  await page.navigate(url(ctx, backend));
  return page;
}

const settled = (page: Page) =>
  page.eval(
    "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))",
  );

async function shoot(page: Page, file: string) {
  const png = await page.screenshot().catch(() => null);
  if (png) writeFileSync(join(OUT, file), png);
}

/** Rejects whatever approvals an action left waiting, so the next action starts clean. */
async function clearApprovals(server: Server) {
  const { approvals } = (await rpc(server, server.token, "approval.list", {})) as {
    approvals: { id: string }[];
  };
  for (const a of approvals) await rpc(server, server.token, "approval.reject", { id: a.id });
}

/**
 * The scan's own probe: a banner that pushes the toolbar down 700 ms after a click. A scan that
 * does not report it is broken, and fails before anything else is trusted.
 */
const PROBE: Action = {
  id: "probe.late-banner",
  act: [{ do: "click", target: '[data-handle="tab:process"]' }],
};
const PLANT = `setTimeout(() => {
  const b = document.createElement("div");
  b.style.height = "24px";
  document.getElementById("root")?.prepend(b);
}, 700)`;

async function runAction(ctx: Ctx, action: Action): Promise<ActionVerdict> {
  const page = await open(ctx, action.backend ?? "sample");
  try {
    await page.waitFor(`document.querySelector('[data-handle="toolbar"]')`, 30_000);
    await page.eval("document.fonts.ready.then(() => true)");
    await sleep(800);
    for (const step of action.setup ?? []) await runStep(page, ctx, step, false);
    await sleep(400);
    await settled(page);
    await page.eval(call(arm));
    await settled(page);
    if (action === PROBE) await page.eval(PLANT);
    for (const step of action.act) await runStep(page, ctx, step, true);
    await sleep(action.settle ?? 1500);
    const rec = await page.eval<Recording>(call(take));
    // The raw recording, for diagnosing a finding: what moved, when, against which inputs.
    writeFileSync(join(OUT, `action-${action.id}.json`), JSON.stringify(rec));
    await shoot(page, `action-${action.id}.png`);
    return judgeAction(action, rec);
  } catch (e) {
    await shoot(page, `action-${action.id}.error.png`);
    return judgeAction(action, null, e instanceof Error ? e.message.split("\n")[0] : String(e));
  } finally {
    await page.close();
    if (action.backend === "server" && ctx.server) await clearApprovals(ctx.server).catch(() => {});
  }
}

async function runLoading(ctx: Ctx, state: LoadingState): Promise<LoadingVerdict> {
  const paused: string[] = [];
  const modules = state.hold.modules ?? [];
  let off = () => {};
  const page = await open(ctx, state.backend ?? "sample", async (p) => {
    if (state.hold.commands?.length)
      await p.send("Page.addScriptToEvaluateOnNewDocument", {
        source: call(hold, state.hold.commands, true),
      });
    if (modules.length === 0) return;
    await p.send("Network.enable");
    await p.send("Network.setCacheDisabled", { cacheDisabled: true });
    off = p.cdp.on((method, params, session) => {
      if (method !== "Fetch.requestPaused" || session !== p.session) return;
      const { requestId, request } = params as { requestId: string; request: { url: string } };
      if (modules.some((m) => request.url.includes(m))) paused.push(requestId);
      else void p.send("Fetch.continueRequest", { requestId }).catch(() => {});
    });
    await p.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
  });
  const shot = (k: string) => `loading-${state.id}-${k}.png`;
  try {
    const isBoot = state.trigger.length === 0;
    if (!isBoot) {
      await page.waitFor(`document.querySelector('[data-handle="toolbar"]')`, 30_000);
      await sleep(600);
      for (const step of state.setup ?? []) await runStep(page, ctx, step, false);
      for (const step of state.trigger) await runStep(page, ctx, step, false);
    }
    await page.waitFor(`document.querySelector(${JSON.stringify(state.skeleton)})`, 20_000);
    await page.eval("document.fonts.ready.then(() => true)");
    await sleep(300);
    // Judge the swap only: what the trigger itself opened is the user's doing.
    await page.eval(call(arm));
    const skeleton = state.pairs
      ? await page.eval<Record<string, Box | null>>(
          call(boxes, Object.fromEntries(Object.entries(state.pairs).map(([k, v]) => [k, v[0]]))),
        )
      : await page.eval<Record<string, Box>>(call(structure, state.skeleton));
    await shoot(page, shot("skeleton"));
    for (const id of paused.splice(0)) await page.send("Fetch.continueRequest", { requestId: id });
    if (state.hold.commands?.length) await page.eval(call(hold, state.hold.commands, false));
    await page.waitFor(
      `document.querySelector(${JSON.stringify(state.loaded)}) && !document.querySelector(${JSON.stringify(state.skeleton)})`,
      20_000,
    );
    await sleep(1200);
    const loaded = state.pairs
      ? await page.eval<Record<string, Box | null>>(
          call(boxes, Object.fromEntries(Object.entries(state.pairs).map(([k, v]) => [k, v[1]]))),
        )
      : await page.eval<Record<string, Box>>(call(structure, state.loaded));
    const rec = await page.eval<Recording>(call(take));
    await shoot(page, shot("loaded"));
    const valid = (r: Record<string, Box | null>) =>
      Object.values(r).filter((b): b is Box => b !== null);
    await page.eval(call(outline, valid(skeleton), valid(loaded)));
    await shoot(page, shot("overlay"));
    return compareStructure(state.id, skeleton, loaded, rec, null, state.live);
  } catch (e) {
    await shoot(page, shot("error"));
    return compareStructure(state.id, {}, {}, null, e instanceof Error ? e.message : String(e));
  } finally {
    off();
    for (const id of paused)
      await page.send("Fetch.continueRequest", { requestId: id }).catch(() => {});
    await page.close();
  }
}

async function pool<T, R>(items: readonly T[], n: number, fn: (item: T, w: number) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, n) }, async (_, w) => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i] as T, w);
      }
    }),
  );
  return out;
}

async function main(): Promise<number> {
  const t0 = Date.now();
  const only = (id: string) => !opt.only || id.includes(opt.only);
  const actions = ACTIONS.filter((a) => only(a.id));
  const loading = LOADING.filter((l) => only(l.id));
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  let vite: ChildProcess | null = null;
  let scratch: { child: ChildProcess; dir: string; server: Server } | null = null;
  let browser: Browser | null = null;
  try {
    const v = await startVite();
    vite = v.child;
    const base = v.base;
    const needsServer = [...actions, ...loading].some((x) => x.backend === "server");
    if (needsServer) scratch = await startScratchServer(base);
    browser = await launchChrome();
    const b = browser;
    // Warm Vite's dependency optimiser so the first measured page is not a cold reload.
    const warmCtx = await Page.context(b.cdp);
    const warm = await Page.create(b.cdp, warmCtx, 1280, 720);
    await warm.navigate(`${base}/?sample`);
    await warm.waitFor(`document.querySelector('[data-handle="toolbar"]')`, 90_000).catch(() => {});
    for (const tab of ["layout", "3d", "experiments", "results"]) {
      await warm.click(`[data-handle="tab:${tab}"]`).catch(() => {});
      await sleep(1500);
    }
    await warm.close();
    await Page.disposeContext(b.cdp, warmCtx);

    const workers = Math.max(1, Number(opt.concurrency));
    const ctxs = await Promise.all(
      Array.from(
        { length: workers },
        async (): Promise<Ctx> => ({
          browser: b,
          context: await Page.context(b.cdp),
          base,
          server: scratch?.server ?? null,
        }),
      ),
    );
    // Server actions share one project and one approvals queue: run them one at a time.
    const local = actions.filter((a) => a.backend !== "server");
    const remote = actions.filter((a) => a.backend === "server");
    const log = (id: string, text: string) => console.log(`${id.padEnd(28)} ${text}`);
    const probe = await runAction(ctxs[0] as Ctx, PROBE);
    if (probe.problems.length === 0) {
      console.error(
        `The scan missed its planted shift (${probe.error ?? "no problems"}): it is broken.`,
      );
      return 1;
    }
    const first = [
      ...(await pool(local, workers, (a, w) => runAction(ctxs[w] as Ctx, a))),
      ...(await pool(remote, 1, (a) => runAction(ctxs[0] as Ctx, a))),
    ];
    // Parallel pages share the CPU, so a render can stall long enough to look late. A finding
    // counts only if it comes back with the action run alone: a real shift always does.
    const verdicts: ActionVerdict[] = [];
    for (const v of first) {
      const action = actions.find((a) => a.id === v.id) as Action;
      verdicts.push(v.error || v.problems.length ? await runAction(ctxs[0] as Ctx, action) : v);
    }
    for (const v of verdicts) log(v.id, v.error ?? (v.problems.join("; ") || "still"));
    const states: LoadingVerdict[] = [];
    for (const s of loading) {
      const res = await runLoading(ctxs[0] as Ctx, s);
      states.push(res);
      log(
        `loading:${s.id}`,
        res.error ??
          `match ${res.match}%${res.problems.length ? `; ${res.problems.join("; ")}` : ""}`,
      );
    }
    const report = { actions: verdicts, loading: states };
    writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 1)}\n`);
    console.log(
      `\n${verdicts.length} actions, ${states.length} loading states in ${((Date.now() - t0) / 1000).toFixed(1)} s; report: ${join(OUT, "report.json")}`,
    );

    if (opt.only) return verdicts.some((v) => v.error || v.problems.length) ? 1 : 0;
    const baseline: Baseline | null = existsSync(BASELINE)
      ? (JSON.parse(readFileSync(BASELINE, "utf8")) as Baseline)
      : null;
    if (opt["update-baseline"]) {
      const next: Baseline = {
        actions: Object.fromEntries(verdicts.map((v) => [v.id, v.problems.length])),
        loading: Object.fromEntries(states.map((s) => [s.id, s.match])),
      };
      writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
      console.log(`baseline written: ${BASELINE}`);
      return 0;
    }
    if (!baseline) {
      console.error("No baseline.json yet: run with --update-baseline.");
      return 1;
    }
    const verdict = ratchet(verdicts, states, baseline);
    for (const line of verdict.better)
      console.log(`  better: ${line} (lock it in with --update-baseline)`);
    if (!verdict.ok) {
      console.error("Layout stability got worse:");
      for (const line of verdict.worse) console.error(`  ${line}`);
      return 1;
    }
    console.log("Layout stability holds the baseline.");
    return 0;
  } finally {
    const quietly = (p: Promise<unknown> | undefined) =>
      p?.catch((e) => console.warn(`cleanup: ${e}`));
    if (scratch && agentToken)
      await quietly(
        rpc(scratch.server, scratch.server.token, "agent.revoke_token", { name: "layout-scan" }),
      );
    await quietly(browser?.close());
    await quietly(stop(vite));
    if (scratch) {
      await quietly(stop(scratch.child));
      rmSync(scratch.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
}

process.exitCode = await main();
