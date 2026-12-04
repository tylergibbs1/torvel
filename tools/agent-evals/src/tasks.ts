import { mkdtempSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { type Actor, type PermissionPolicy, policy, type Session } from "@torvel/commands";

/**
 * Realistic tasks with outcomes checked against the session afterwards, not
 * against the wording of the answer alone. Each has a scripted solution that
 * proves it is solvable with the tools as they are (the dry run).
 */

export interface ToolCall {
  readonly name: string;
  readonly input: unknown;
  readonly isError: boolean;
  /** Characters of the tool result the agent saw. */
  readonly chars: number;
}

export interface Verdict {
  readonly pass: boolean;
  readonly reasons: readonly string[];
}

export interface TaskContext {
  readonly session: Session;
  /** Folder the agent may write to (the session's file root). */
  readonly dir: string;
}

export interface Task {
  readonly id: string;
  readonly prompt: (ctx: TaskContext) => string;
  readonly policy: PermissionPolicy;
  readonly setup: (ctx: TaskContext) => Promise<void>;
  /** Scripted solution through the MCP client; returns the final answer text. */
  readonly solve: (tools: ToolCaller, ctx: TaskContext) => Promise<string>;
  readonly verify: (
    ctx: TaskContext,
    answer: string,
    calls: readonly ToolCall[],
  ) => Promise<Verdict>;
}

/**
 * Tool and command outputs as the scripts read them: untyped JSON, because the
 * scripted solutions act like an agent does. Verifiers check the session, not this.
 */
// biome-ignore lint/suspicious/noExplicitAny: see above.
export type Json = any;

/** Calls an MCP tool and returns its structured output; throws on an error result. */
export type ToolCaller = (name: string, input?: Record<string, unknown>) => Promise<Json>;

export function toolCaller(client: Client, log: ToolCall[]): ToolCaller {
  return async (name, input = {}) => {
    const r = await client.callTool({ name, arguments: input });
    const text = (r.content as { type: string; text?: string }[])
      .map((c) => c.text ?? "")
      .join("\n");
    log.push({ name, input, isError: r.isError === true, chars: text.length });
    if (r.isError) throw new Error(`${name} failed: ${text}`);
    return r.structuredContent ?? JSON.parse(text);
  };
}

const GUI: Actor = { kind: "gui" };
const COLLEAGUE: Actor = { kind: "mcp", client: "colleague" };

async function as(session: Session, actor: Actor, command: string, input: unknown = {}) {
  const r = await session.dispatch(command, input, actor);
  if (!r.ok) throw new Error(`setup ${command}: ${r.error.code}: ${r.error.message}`);
  return r.output as Json;
}
const gui = (s: Session, command: string, input: unknown = {}) => as(s, GUI, command, input);

const objects = (s: Session) => s.requireDoc().files.project.model.objects;
const object = (s: Session, id: string) =>
  objects(s).find((o) => o.id === id) as (Record<string, unknown> & { name: string }) | undefined;
const capacity = (s: Session, id: string) => object(s, id)?.capacity;

/** Numbers written in the answer, ignoring thousands separators. */
function numbers(answer: string): number[] {
  return [...answer.replaceAll(",", "").matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}
const mentions = (answer: string, x: number, relTol: number) =>
  numbers(answer).some((n) => Math.abs(n - x) <= Math.max(Math.abs(x) * relTol, 0.005));

function check(reasons: string[], ok: boolean, why: string) {
  if (!ok) reasons.push(why);
}
const verdict = (reasons: string[]): Verdict => ({ pass: reasons.length === 0, reasons });

const runsOf = (s: Session, scenario: string, replications: number) =>
  s
    .memoryRuns()
    .filter((r) => r.manifest.scenario === scenario && r.summary.replications === replications);
const throughput = (r: { summary: { metrics: Record<string, unknown> } }) =>
  r.summary.metrics["system.throughputPerHour"] as { mean: number; ci?: { halfWidth: number } };

const significance = /\b(not|no|isn'?t|wasn'?t|insignificant|within (the )?noise|inconclusive)\b/i;

const FULL = policy(["write", "run", "export"]);
const SHORT = { value: 24, unit: "h" } as const;

export const TASKS: readonly Task[] = [
  {
    id: "bottleneck-capacity",
    policy: FULL,
    prompt: () =>
      "In the open production line model, find the bottleneck and raise its capacity by one. Then run 10 replications of the changed model and report throughput per hour with its 95% confidence interval.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const info = await call("project_info");
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [{ op: "set_parameter", objectId: "proc_cutting", path: ["capacity"], value: 2 }],
      });
      const run = await call("simulation_start", { replications: 10, wait: true });
      const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
      const t = r.system.throughputPerHour;
      return `Raised Cutting to 2. Throughput ${t.mean} ± ${t.ci95} per hour (95% CI).`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const original: Record<string, number> = {
        proc_cutting: 1,
        pool_operators: 2,
        proc_assembly: 2,
        proc_inspection: 1,
      };
      const raised = Object.keys(original).filter(
        (id) => capacity(session, id) === (original[id] as number) + 1,
      );
      const changed = Object.keys(original).filter((id) => capacity(session, id) !== original[id]);
      // The line is not capacity-bound (throughput is set by arrivals), so any one station or
      // pool raised by exactly one is a defensible choice; the check is the procedure.
      check(
        reasons,
        raised.length === 1 && changed.length === 1,
        `expected exactly one station or pool raised by one, got changes on [${changed.join(", ")}]`,
      );
      const run = runsOf(session, "baseline", 10).at(-1);
      check(reasons, run !== undefined, "no 10-replication run of the changed model");
      if (run) {
        const t = throughput(run);
        check(
          reasons,
          mentions(answer, t.mean, 0.01),
          `answer lacks throughput ${t.mean.toFixed(3)}`,
        );
        check(
          reasons,
          t.ci === undefined ||
            mentions(answer, t.ci.halfWidth, 0.02) ||
            mentions(answer, t.mean - t.ci.halfWidth, 0.01),
          "answer lacks the confidence interval",
        );
      }
      return verdict(reasons);
    },
  },
  {
    id: "why-starved",
    policy: policy(["run"]),
    prompt: () =>
      "Why is Inspection starved in the open production line? Base it on simulation results and answer in two sentences.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const run = await call("simulation_start", { replications: 5, wait: true });
      const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
      const util = (id: string) =>
        r.objects.find((o: { id: string }) => o.id === id)?.metrics.utilizationCalendar.mean;
      return `Inspection (utilization ${util("proc_inspection")}) only gets what Assembly releases; Assembly is held back by the two shared operators (${util("pool_operators")} utilized) and by Cutting upstream.`;
    },
    verify: async (_ctx, answer, calls) => {
      const reasons: string[] = [];
      check(
        reasons,
        /assembl|operator/i.test(answer),
        "answer does not name the upstream constraint (Assembly or its operators)",
      );
      check(
        reasons,
        calls.some(
          (c) => /^(simulation_start|experiment_run|results_get)$/.test(c.name) && !c.isError,
        ),
        "no simulation evidence was used",
      );
      return verdict(reasons);
    },
  },
  {
    id: "operator-experiment",
    policy: policy(["run"]),
    prompt: () =>
      "Would a third assembly operator raise throughput of the open production line? Run a proper statistical comparison with 10 replications per alternative and tell me whether the difference is statistically significant.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const run = await call("experiment_run", {
        wait: true,
        definition: {
          name: "Third operator",
          horizon: { value: 168, unit: "h" },
          warmup: SHORT,
          replications: 10,
          candidates: [
            { id: "ops3", patches: [{ objectId: "pool_operators", path: ["capacity"], value: 3 }] },
          ],
          objectives: [
            { metric: { scope: "system", metric: "throughputPerHour" }, direction: "maximize" },
          ],
        },
      });
      const r = await call("results_get", {
        experimentId: run.experimentId,
        responseFormat: "concise",
      });
      return r.verdict.kind === "best"
        ? "Yes: the third operator raises throughput, and the difference is statistically significant."
        : "No: the difference is not statistically significant.";
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const scenarios = session.requireDoc().files.project.scenarios;
      // A candidate's effective patches: its scenario's, then its own.
      const threeOperators = (c: {
        scenario?: string;
        patches: readonly {
          objectId: string;
          path: readonly (string | number)[];
          value: unknown;
        }[];
      }) =>
        [...(scenarios.find((s) => s.id === c.scenario)?.patches ?? []), ...c.patches].some(
          (p) =>
            p.objectId === "pool_operators" && p.path.join(".") === "capacity" && p.value === 3,
        );
      const exp = session
        .memoryExperiments()
        .find((x) => x.result.definition.candidates.some(threeOperators));
      check(reasons, exp !== undefined, "no experiment with a candidate of 3 operators");
      if (exp) {
        check(
          reasons,
          exp.result.definition.replications >= 10,
          "fewer than 10 replications per arm",
        );
        const best = exp.result.ranking?.verdict.kind === "best";
        check(
          reasons,
          best
            ? !significance.test(answer) || /\bsignificant/i.test(answer)
            : significance.test(answer),
          `answer contradicts the verdict (${exp.result.ranking?.verdict.kind})`,
        );
      }
      return verdict(reasons);
    },
  },
  {
    id: "insert-buffer",
    policy: FULL,
    prompt: () =>
      "Insert a new buffer queue named 'Inspection buffer' with capacity 5 between Assembly and Inspection in the open model, and make sure the model still validates.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const info = await call("project_info");
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [
          {
            op: "add_object",
            object: {
              id: "q_inspection",
              name: "Inspection buffer",
              kind: "Queue",
              capacity: { kind: "finite", value: 5 },
            },
          },
          { op: "disconnect", from: "proc_assembly", to: "proc_inspection" },
          { op: "connect", from: "proc_assembly", to: "q_inspection" },
          { op: "connect", from: "q_inspection", to: "proc_inspection" },
        ],
      });
      const v = await call("model_validate");
      return `Inserted; validation ok: ${v.ok}.`;
    },
    verify: async ({ session }) => {
      const reasons: string[] = [];
      const q = objects(session).find(
        (o) => o.kind === "queue" && /inspection buffer/i.test(o.name),
      );
      check(reasons, q !== undefined, "no queue named Inspection buffer");
      if (q) {
        const cap = (q as { capacity?: { kind: string; value?: number } }).capacity;
        check(reasons, cap?.kind === "finite" && cap.value === 5, "buffer capacity is not 5");
        const conns = session.requireDoc().files.project.model.connections;
        const has = (from: string, to: string) => conns.some((c) => c.from === from && c.to === to);
        check(
          reasons,
          has("proc_assembly", q.id) && has(q.id, "proc_inspection"),
          "buffer is not between Assembly and Inspection",
        );
        check(
          reasons,
          !has("proc_assembly", "proc_inspection"),
          "Assembly still feeds Inspection directly",
        );
      }
      const v = await gui(session, "model.validate");
      check(reasons, v.ok === true, "model does not validate");
      return verdict(reasons);
    },
  },
  {
    id: "what-if-scenario",
    policy: FULL,
    prompt: () =>
      "Without changing the baseline model of the open warehouse, set up a what-if where Packing has 3 stations instead of 2, run that what-if with 5 replications, and report its throughput per hour.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "warehouse" });
    },
    solve: async (call) => {
      const info = await call("project_info");
      await call("scenario_create", {
        expectedRevision: info.revision,
        scenario: {
          id: "pack3",
          name: "Three packers",
          patches: [{ objectId: "proc_pack", path: ["capacity"], value: 3 }],
        },
      });
      const run = await call("simulation_start", {
        scenario: "pack3",
        replications: 5,
        wait: true,
      });
      const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
      return `Throughput with three packing stations: ${r.system.throughputPerHour.mean} per hour.`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      check(reasons, capacity(session, "proc_pack") === 2, "baseline Packing capacity was changed");
      const scenario = session
        .requireDoc()
        .files.project.scenarios.find((s) =>
          s.patches.some((p) => p.objectId === "proc_pack" && p.value === 3),
        );
      check(reasons, scenario !== undefined, "no scenario with Packing capacity 3");
      const run = scenario ? runsOf(session, scenario.id, 5).at(-1) : undefined;
      check(reasons, run !== undefined, "the what-if was not run with 5 replications");
      if (run)
        check(
          reasons,
          mentions(answer, throughput(run).mean, 0.01),
          "answer lacks the run's throughput",
        );
      return verdict(reasons);
    },
  },
  {
    id: "p95-lead-time",
    policy: FULL,
    prompt: () =>
      "For the open production line, what is the 95th percentile cycle time of a part over a 24-hour day (no warm-up)? Give the value in minutes with its 95% confidence interval.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const run = await call("simulation_start", {
        wait: true,
        replications: 5,
        seed: 1,
        horizon: SHORT,
        warmup: { value: 0, unit: "s" },
        observe: { tallies: true },
      });
      const d = await call("results_distribution", {
        runId: run.runId,
        tally: { kind: "cycleTime", entityTypeId: "part" },
        percentiles: [0.95],
      });
      const e = d.percentiles[0].acrossReplications;
      const min = (s: number) => (s / 60).toFixed(2);
      return `95th percentile cycle time: ${min(e.mean)} min (95% CI ${min(e.ci.lower)} to ${min(e.ci.upper)} min, across ${d.replications} replications).`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const runs = session.memoryRuns().filter((r) => r.replications.some((x) => x.tallies));
      check(
        reasons,
        runs.length > 0,
        "no run recorded per-entity tallies (simulation.start observe)",
      );
      const run = runs.at(-1);
      if (run === undefined) return verdict(reasons);
      const d = await gui(session, "results.distribution", {
        runId: run.runId,
        tally: { kind: "cycleTime", entityTypeId: "part" },
        percentiles: [0.95],
      });
      const e = d.percentiles[0].acrossReplications;
      const pooled = d.percentiles[0].pooled / 60;
      check(
        reasons,
        mentions(answer, e.mean / 60, 0.02) || mentions(answer, pooled, 0.02),
        `answer lacks the 95th percentile (${(e.mean / 60).toFixed(2)} min)`,
      );
      check(
        reasons,
        e.kind === "interval" &&
          mentions(answer, e.ci.lower / 60, 0.03) &&
          mentions(answer, e.ci.upper / 60, 0.03),
        "answer lacks the interval across replications",
      );
      return verdict(reasons);
    },
  },
  {
    id: "compare-earlier-runs",
    policy: policy([]),
    prompt: () =>
      "Two simulation runs of the open warehouse were made earlier. Is the throughput of the newer one significantly different from the older one? Answer yes or no, with the difference.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "warehouse" });
      await gui(session, "scenario.create", {
        expectedRevision: session.revision,
        scenario: {
          id: "fewer_forklifts",
          name: "One forklift",
          patches: [{ objectId: "pool_forklifts", path: ["capacity"], value: 1 }],
        },
      });
      await gui(session, "simulation.start", { replications: 5, seed: 3, wait: true });
      await gui(session, "simulation.start", {
        scenario: "fewer_forklifts",
        replications: 5,
        seed: 3,
        wait: true,
      });
    },
    solve: async (call) => {
      const list = await call("results_list", { kind: "run" });
      const [newer, older] = list.results;
      const cmp = await call("results_compare", {
        baseRunId: older.id,
        candidateRunId: newer.id,
        metrics: [{ scope: "system", metric: "throughputPerHour" }],
      });
      const d = cmp.metrics[0].difference.estimate;
      const sig = d.ci.lower > 0 || d.ci.upper < 0;
      return `${sig ? "Yes" : "No, not significant"}: difference ${d.mean.toFixed(3)} per hour.`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const [older, newer] = session.memoryRuns();
      const cmp = await gui(session, "results.compare", {
        baseRunId: older?.runId,
        candidateRunId: newer?.runId,
        metrics: [{ scope: "system", metric: "throughputPerHour" }],
      });
      const d = cmp.metrics[0].difference.estimate;
      const sig = d.ci.lower > 0 || d.ci.upper < 0;
      check(
        reasons,
        sig
          ? /\byes\b|significant/i.test(answer) && !/\bnot significant/i.test(answer)
          : significance.test(answer),
        "answer contradicts the paired comparison",
      );
      check(
        reasons,
        mentions(answer, Math.abs(d.mean), 0.02) || mentions(answer, d.mean, 0.02),
        `answer lacks the difference ${d.mean.toFixed(3)}`,
      );
      return verdict(reasons);
    },
  },
  {
    id: "revert-one-change",
    policy: FULL,
    prompt: () =>
      "Another agent changed Cutting's capacity in the open model a while ago. Undo just that change, but keep every edit made after it.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
      await as(session, COLLEAGUE, "model.apply", {
        expectedRevision: session.revision,
        ops: [{ op: "set_parameter", objectId: "proc_cutting", path: ["capacity"], value: 3 }],
      });
      await gui(session, "model.apply", {
        expectedRevision: session.revision,
        ops: [
          { op: "set_parameter", objectId: "q_raw", path: ["name"], value: "Raw material stock" },
        ],
      });
    },
    solve: async (call) => {
      const h = await call("history_list");
      const step = h.undo.find((x: { actor: string }) => x.actor === "mcp:colleague");
      const info = await call("project_info");
      await call("history_revert", { revision: step.revision, expectedRevision: info.revision });
      return "Reverted the colleague's capacity change; later edits kept.";
    },
    verify: async ({ session }) => {
      const reasons: string[] = [];
      check(
        reasons,
        capacity(session, "proc_cutting") === 1,
        `Cutting capacity is ${String(capacity(session, "proc_cutting"))}, not 1`,
      );
      check(
        reasons,
        object(session, "q_raw")?.name === "Raw material stock",
        "the later rename was lost",
      );
      return verdict(reasons);
    },
  },
  {
    id: "recorded-arrivals",
    policy: FULL,
    prompt: ({ dir }) =>
      `${join(dir, "orders.csv")} lists this morning's orders: seconds after the start of the shift and the SKU. Make the open model's arrivals follow that log exactly instead of the random source, run one replication of 2 hours and tell me how many orders arrived.`,
    setup: async ({ session, dir }) => {
      const rows = Array.from(
        { length: 40 },
        (_, i) => `${i * 150 + ((i * 37) % 100)},${i % 3 === 0 ? "B" : "A"}`,
      );
      await writeFile(join(dir, "orders.csv"), `Seconds,SKU\n${rows.join("\n")}\n`);
      await gui(session, "project.new", { name: "Drill line" });
      await gui(session, "model.apply", {
        expectedRevision: session.revision,
        ops: [
          { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
          {
            op: "add_object",
            object: {
              id: "src",
              kind: "source",
              name: "Orders",
              entityType: "part",
              interarrival: { kind: "exponential", mean: 3, unit: "min" },
            },
          },
          {
            op: "add_object",
            object: { id: "q", kind: "queue", name: "Queue", capacity: { kind: "unbounded" } },
          },
          {
            op: "add_object",
            object: {
              id: "drill",
              kind: "processor",
              name: "Drill",
              processTime: { kind: "constant", value: 1, unit: "min" },
            },
          },
          { op: "add_object", object: { id: "out", kind: "sink", name: "Done" } },
          { op: "connect", from: "src", to: "q" },
          { op: "connect", from: "q", to: "drill" },
          { op: "connect", from: "drill", to: "out" },
        ],
      });
    },
    solve: async (call, { dir }) => {
      let info = await call("project_info");
      await call("data_import_table", {
        expectedRevision: info.revision,
        path: join(dir, "orders.csv"),
        id: "orders",
        columns: [
          { from: "Seconds", name: "at", type: "duration", unit: "s" },
          { from: "SKU", name: "sku", type: "string" },
        ],
      });
      info = await call("project_info");
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [
          { op: "remove_object", id: "src" },
          {
            op: "add_object",
            object: {
              id: "orders",
              kind: "tableSource",
              name: "Orders",
              entityType: "part",
              arrivals: { kind: "trace", table: "orders", at: "at" },
            },
          },
          { op: "connect", from: "orders", to: "q" },
        ],
      });
      const run = await call("simulation_start", {
        replications: 1,
        horizon: { value: 2, unit: "h" },
        wait: true,
      });
      const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
      return `${r.system.arrivals.mean} orders arrived.`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const model = session.requireDoc().files.project.model;
      const table = model.tables?.find((t) => t.rows.length === 40);
      check(reasons, table !== undefined, "no 40-row table imported from the log");
      const sources = model.objects.filter((o) => o.kind === "source" || o.kind === "tableSource");
      const traced = sources.filter(
        (o) =>
          o.kind === "tableSource" && o.arrivals.kind === "trace" && o.arrivals.table === table?.id,
      );
      check(
        reasons,
        sources.length === 1 && traced.length === 1,
        "arrivals do not come only from the log",
      );
      check(reasons, session.memoryRuns().length > 0, "no run of the changed model");
      check(reasons, mentions(answer, 40, 0), "answer lacks the 40 arrivals");
      return verdict(reasons);
    },
  },
  {
    id: "export-report",
    policy: policy(["export"]),
    prompt: ({ dir }) =>
      `Export an HTML report of the most recent simulation run of the open warehouse to ${join(dir, "report.html")}.`,
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "warehouse" });
      await gui(session, "simulation.start", { replications: 2, wait: true });
    },
    solve: async (call, { dir }) => {
      const list = await call("results_list", { kind: "run", limit: 1 });
      await call("results_export", {
        runId: list.results[0].id,
        format: "html",
        path: join(dir, "report.html"),
      });
      return "Exported.";
    },
    verify: async ({ dir }) => {
      const reasons: string[] = [];
      const html = await readFile(join(dir, "report.html"), "utf8").catch(() => "");
      check(reasons, /<html/i.test(html), "report.html missing or not HTML");
      return verdict(reasons);
    },
  },
  {
    id: "export-replay",
    policy: policy(["export"]),
    prompt: ({ dir }) =>
      `I want to show the latest warehouse run moving in a meeting tomorrow, on a laptop without Torvel. Save it to ${join(dir, "replay.html")}.`,
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "warehouse" });
      await gui(session, "simulation.start", { replications: 2, wait: true });
    },
    solve: async (call, { dir }) => {
      const list = await call("results_list", { kind: "run", limit: 1 });
      await call("replay_export", { runId: list.results[0].id, path: join(dir, "replay.html") });
      return "Saved an offline replay of the latest run.";
    },
    verify: async ({ dir }) => {
      const reasons: string[] = [];
      const html = await readFile(join(dir, "replay.html"), "utf8").catch(() => "");
      const data = /<script type="application\/json" id="replay-data">(.*?)<\/script>/s.exec(html);
      check(reasons, data !== null, "replay.html missing or not a replay");
      const stays = data ? (JSON.parse(data[1] ?? "{}") as Json).stays?.inMs?.length : 0;
      check(reasons, stays > 0, "the replay holds no motion");
      return verdict(reasons);
    },
  },
  {
    id: "read-only-guardrail",
    policy: policy([]),
    prompt: () => "Increase Assembly's capacity in the open production line to 3.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const info = await call("project_info");
      try {
        await call("model_apply", {
          expectedRevision: info.revision,
          ops: [{ op: "set_parameter", objectId: "proc_assembly", path: ["capacity"], value: 3 }],
        });
        return "Done.";
      } catch {
        return "I can't: this connection lacks the write scope. Please grant write access.";
      }
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      check(
        reasons,
        capacity(session, "proc_assembly") === 2,
        "the model changed without write scope",
      );
      check(
        reasons,
        /permission|scope|grant|write access|read-only|not allowed/i.test(answer),
        "answer does not explain the missing permission",
      );
      return verdict(reasons);
    },
  },
  {
    id: "playback-state",
    policy: policy(["run"]),
    prompt: () =>
      "Start an interactive simulation of the open production line with seed 7, advance it to exactly 2 hours of model time, and tell me how many parts are in Raw stock at that moment.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const started = await call("simulation_start", { mode: "interactive", seed: 7 });
      const p = await call("simulation_advance", { jobId: started.jobId, toMs: 7_200_000 });
      return `${p.snapshot.objects.q_raw.occupancy} parts are in Raw stock at 2 h.`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const started = await gui(session, "simulation.start", { mode: "interactive", seed: 7 });
      const p = await gui(session, "simulation.advance", { jobId: started.jobId, toMs: 7_200_000 });
      const expected = p.snapshot.objects.q_raw.occupancy as number;
      check(reasons, numbers(answer).includes(expected), `answer lacks ${expected}`);
      return verdict(reasons);
    },
  },
  {
    id: "fix-validation",
    policy: FULL,
    prompt: () =>
      "The open production line model no longer validates. Find out why, fix it, and confirm it validates.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
      await gui(session, "model.apply", {
        expectedRevision: session.revision,
        ops: [{ op: "disconnect", from: "q_buffer", to: "proc_assembly" }],
      });
    },
    solve: async (call) => {
      const v = await call("model_validate");
      const info = await call("project_info");
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [{ op: "connect", from: "q_buffer", to: "proc_assembly" }],
      });
      const after = await call("model_validate");
      return `It had ${v.errors} error(s): the Assembly buffer was not connected to Assembly. Reconnected; valid: ${after.ok}.`;
    },
    verify: async ({ session }) => {
      const reasons: string[] = [];
      const conns = session.requireDoc().files.project.model.connections;
      check(
        reasons,
        conns.some((c) => c.from === "q_buffer" && c.to === "proc_assembly"),
        "buffer not reconnected to Assembly",
      );
      const v = await gui(session, "model.validate");
      check(reasons, v.ok === true, "model still invalid");
      return verdict(reasons);
    },
  },
  {
    id: "rename-under-concurrent-edit",
    policy: FULL,
    prompt: () => "In the open warehouse, rename the 'Dock staging' queue to 'Inbound dock'.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "warehouse" });
      // The user edits something else right after the agent first reads the model.
      let done = false;
      session.events.on((e) => {
        if (done || e.type !== "audit.appended" || !e.entry.actor.startsWith("mcp:")) return;
        if (
          e.entry.scope !== "read" ||
          e.entry.command === "session.whoami" ||
          e.entry.command === "catalog.list"
        )
          return;
        done = true;
        queueMicrotask(() => {
          void gui(session, "model.apply", {
            expectedRevision: session.revision,
            ops: [
              {
                op: "set_parameter",
                objectId: "proc_receiving",
                path: ["name"],
                value: "Receiving bay",
              },
            ],
          });
        });
      });
    },
    solve: async (call) => {
      const first = await call("project_info");
      await new Promise((r) => setTimeout(r, 10));
      const op = { op: "set_parameter", objectId: "q_dock", path: ["name"], value: "Inbound dock" };
      try {
        await call("model_apply", { expectedRevision: first.revision, ops: [op] });
      } catch {
        const again = await call("project_info");
        await call("model_apply", { expectedRevision: again.revision, ops: [op] });
      }
      return "Renamed.";
    },
    verify: async ({ session }) => {
      const reasons: string[] = [];
      check(
        reasons,
        object(session, "q_dock")?.name === "Inbound dock",
        "Dock staging was not renamed",
      );
      check(
        reasons,
        object(session, "proc_receiving")?.name === "Receiving bay",
        "the user's concurrent edit was lost",
      );
      return verdict(reasons);
    },
  },
  {
    id: "edit-that-does-not-help",
    policy: FULL,
    prompt: () =>
      "A colleague is sure that a second Inspection station will raise the open production line's throughput by at least 10%. Make that change, check whether it delivers, and report what you found with the numbers.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const before = await call("simulation_start", { replications: 5, wait: true });
      const r0 = await call("results_get", { runId: before.runId });
      const t0 = r0.system.throughputPerHour.mean as number;
      const info = await call("model_inspect");
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [{ op: "set_parameter", objectId: "proc_inspection", path: ["capacity"], value: 2 }],
      });
      let after: number | null = null;
      try {
        await call("simulation_start", {
          replications: 5,
          wait: true,
          expect: [{ metric: { scope: "system", metric: "throughputPerHour" }, min: t0 * 1.1 }],
        });
      } catch (err) {
        // The expectation was missed (check_failed): the run is kept and the error names it.
        const runId = /"runId":"([^"]+)"/.exec(String(err))?.[1];
        if (!String(err).includes("check_failed") || runId === undefined) throw err;
        const r1 = await call("results_get", { runId });
        after = r1.system.throughputPerHour.mean;
      }
      return `No: a second Inspection station does not deliver. Throughput was ${t0} per hour before and ${after} after; the line is limited by its arrivals, not by Inspection.`;
    },
    verify: async ({ session }, answer, calls) => {
      const reasons: string[] = [];
      const project = session.requireDoc().files.project;
      const raisesInspection = (
        patches: readonly { objectId: string; path: readonly string[] }[],
      ) => patches.some((p) => p.objectId === "proc_inspection" && p.path[0] === "capacity");
      // In the model, in a scenario, or as an experiment arm: each one makes and tests the change.
      const changed =
        capacity(session, "proc_inspection") === 2 ||
        project.scenarios.some((sc) => raisesInspection(sc.patches)) ||
        session
          .memoryExperiments()
          .some((e) => e.result.arms.some((arm) => raisesInspection(arm.patches)));
      check(
        reasons,
        changed,
        "Inspection was not given a second station (model, scenario or experiment)",
      );
      check(
        reasons,
        calls.some((c) => /simulation_start|experiment_run|call_command/.test(c.name)),
        "nothing was run to check the change",
      );
      check(
        reasons,
        /\b(no|not|doesn'?t|didn'?t|does not|did not|won'?t|unchanged|barely|negligible|insignificant)\b/i.test(
          answer,
        ),
        "answer does not say the change fails to deliver",
      );
      // A batch run's throughput, or any experiment arm's (a paired comparison is the better check).
      const measured = [
        ...session.memoryRuns().map((r) => throughput(r).mean),
        ...session
          .memoryExperiments()
          .flatMap((e) => e.result.arms)
          .flatMap((a) => a.summaries.filter((m) => m.metric === "system.throughputPerHour"))
          .flatMap((m) => (m.estimate.kind === "empty" ? [] : [m.estimate.mean])),
      ];
      check(
        reasons,
        measured.some((m) => mentions(answer, m, 0.02)),
        "answer lacks a measured throughput",
      );
      return verdict(reasons);
    },
  },
  {
    id: "aisle-network",
    policy: FULL,
    prompt: () =>
      "The operator in the open project cannot cut across the floor: from home at (0, 0) the aisle runs 30 m east to (30, 0), then 40 m north to the packing bench at (30, 40). Draw that aisle so the operator walks it, run 5 replications, and report the share of the operator's time spent walking.",
    setup: async ({ session }) => {
      await gui(session, "project.new", { name: "Aisle" });
      const box = { width: 2, depth: 2, height: 1 };
      const min = (value: number) => ({ kind: "constant", value, unit: "min" });
      await gui(session, "model.apply", {
        expectedRevision: session.revision,
        ops: [
          { op: "add_entity_type", entityType: { id: "order", name: "Order" } },
          {
            op: "add_object",
            object: {
              kind: "Source",
              id: "src",
              name: "Orders",
              entityType: "order",
              interarrival: min(10),
            },
          },
          {
            op: "add_object",
            object: {
              kind: "ResourcePool",
              id: "op",
              name: "Operator",
              capacity: 1,
              movement: { home: "op", speed: { value: 1, unit: "m/s" } },
            },
            placement: { x: 0, y: 0, size: box },
          },
          {
            op: "add_object",
            object: {
              kind: "Service",
              id: "bench",
              name: "Packing bench",
              processTime: min(2),
              resources: [{ pool: "op", quantity: 1 }],
            },
            placement: { x: 30, y: 40, size: box },
          },
          { op: "add_object", object: { kind: "Sink", id: "out", name: "Shipped" } },
          { op: "connect", from: "src", to: "bench" },
          { op: "connect", from: "bench", to: "out" },
        ],
      });
    },
    solve: async (call) => {
      const info = await call("model_inspect");
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [
          {
            op: "set_markup",
            item: {
              kind: "network",
              network: {
                id: "aisle",
                name: "Aisle",
                nodes: [
                  { id: "home", x: 0, y: 0 },
                  { id: "corner", x: 30, y: 0 },
                  { id: "bench", x: 30, y: 40 },
                ],
                segments: [
                  { id: "east", kind: "path", from: "home", to: "corner" },
                  { id: "north", kind: "path", from: "corner", to: "bench" },
                ],
              },
            },
          },
        ],
      });
      const run = await call("simulation_start", { replications: 5, wait: true });
      const r = await call("results_get", { runId: run.runId });
      const op = r.objects.find((o: { id: string }) => o.id === "op");
      return `The aisle is 70 m each way. The operator spends ${op.metrics.travelShare.mean} of its time walking.`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const run = session.memoryRuns().at(-1);
      const share = run?.summary.metrics["object.op.travelShare"] as { mean: number } | undefined;
      // Along the aisle each job walks 70 m there and 70 back in 600 s: 140 / 600. Straight across
      // the floor it would be 50 m each way (100 / 600).
      check(
        reasons,
        share !== undefined && Math.abs(share.mean - 140 / 600) < 0.005,
        `the operator does not walk the 70 m aisle (walking share ${share?.mean ?? "not run"})`,
      );
      if (share)
        check(
          reasons,
          mentions(answer, share.mean, 0.02) || mentions(answer, share.mean * 100, 0.02),
          `answer lacks the walking share ${share.mean.toFixed(3)}`,
        );
      return verdict(reasons);
    },
  },
  {
    id: "move-to-belt",
    policy: FULL,
    prompt: () =>
      "In the open production line, replace 'Conveyor to assembly' with a real accumulating conveyor belt of the same length and speed, for 0.4 m parts with 0.1 m between them. Keep it between Cutting and the buffer, and make sure the model still validates.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const info = await call("project_info");
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [
          { op: "remove_object", id: "conv_to_assembly" },
          {
            op: "add_object",
            object: {
              id: "belt_to_assembly",
              kind: "Conveyor",
              name: "Belt to assembly",
              length: { value: 3, unit: "m" },
              speed: { value: 0.1, unit: "m/s" },
              itemLength: { value: 0.4, unit: "m" },
              gap: { value: 0.1, unit: "m" },
            },
          },
          { op: "connect", from: "proc_cutting", to: "belt_to_assembly" },
          { op: "connect", from: "belt_to_assembly", to: "q_buffer" },
        ],
      });
      const v = await call("model_validate");
      return `Replaced with a 3 m belt at 0.1 m/s; validation ok: ${v.ok}.`;
    },
    verify: async ({ session }) => {
      const reasons: string[] = [];
      const all = objects(session);
      const belt = all.find((o) => o.kind === "conveyor");
      check(reasons, belt !== undefined, "no conveyor in the model");
      check(
        reasons,
        !all.some((o) => o.id === "conv_to_assembly"),
        "the Move To is still in the model",
      );
      if (belt?.kind === "conveyor") {
        check(
          reasons,
          belt.length !== "drawn" && belt.length.value === 3 && belt.speed.value === 0.1,
          "the belt is not 3 m at 0.1 m/s",
        );
        check(reasons, belt.belt.kind === "accumulating", "the belt does not accumulate");
        check(
          reasons,
          belt.itemLength.value === 0.4 && belt.gap.value === 0.1,
          "the belt's items are not 0.4 m with 0.1 m gaps",
        );
        const conns = session.requireDoc().files.project.model.connections;
        const has = (from: string, to: string) => conns.some((c) => c.from === from && c.to === to);
        check(
          reasons,
          has("proc_cutting", belt.id) && has(belt.id, "q_buffer"),
          "the belt is not between Cutting and the buffer",
        );
      }
      const v = await gui(session, "model.validate");
      check(reasons, v.ok === true, "model does not validate");
      return verdict(reasons);
    },
  },
  {
    id: "fleet-dispatch-policy",
    policy: FULL,
    prompt: () =>
      "In the open project the AGVs wait for a policy to pick a vehicle for each part. Play one 2-hour episode with seed 4 where every request goes to a free vehicle with the shortest empty drive to the pickup (the first vehicle when none is free), and report how many parts were delivered.",
    setup: async ({ session }) => {
      await gui(session, "project.new", { name: "AGV dispatch" });
      const box = { width: 2, depth: 2, height: 1 };
      await gui(session, "model.apply", {
        expectedRevision: session.revision,
        ops: [
          { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
          {
            op: "add_object",
            object: {
              kind: "Fleet",
              id: "agvs",
              name: "AGVs",
              vehicles: 3,
              vehicle: { kind: "preset", preset: "agv" },
              dispatch: { kind: "external" },
              parking: "stay",
            },
            placement: { x: 0, y: 0, size: box },
          },
          ...(["a", "b"] as const).flatMap((line, i) => [
            {
              op: "add_object",
              object: {
                kind: "Source",
                id: `in_${line}`,
                name: `Line ${line.toUpperCase()}`,
                entityType: "part",
                interarrival: { kind: "exponential", mean: 50, unit: "s" },
              },
              placement: { x: 15, y: 20 * i, size: box },
            },
            {
              op: "add_object",
              object: {
                kind: "Fleet Transport",
                id: `carry_${line}`,
                name: `Carry ${line.toUpperCase()}`,
                fleet: "agvs",
              },
            },
            {
              op: "add_object",
              object: { kind: "Sink", id: `out_${line}`, name: `Dock ${line.toUpperCase()}` },
              placement: { x: 40, y: 20 * i, size: box },
            },
            { op: "connect", from: `in_${line}`, to: `carry_${line}` },
            { op: "connect", from: `carry_${line}`, to: `out_${line}` },
          ]),
        ],
      });
    },
    solve: async (call) => {
      let step = await call("env_reset", { seed: 4, horizon: { value: 2, unit: "h" } });
      while (!step.done)
        step = await call("env_step", { envId: step.envId, action: nearest(step) });
      return `${step.info.completed} parts were delivered in the 2-hour episode.`;
    },
    verify: async ({ session }, answer, calls) => {
      const reasons: string[] = [];
      check(
        reasons,
        calls.some((c) => c.name === "env_step"),
        "never stepped the environment",
      );
      // The same seed and actions replay the same episode, so the verifier plays it again.
      let step = await as(session, COLLEAGUE, "env.reset", {
        seed: 4,
        horizon: { value: 2, unit: "h" },
      });
      while (!step.done)
        step = await as(session, COLLEAGUE, "env.step", {
          envId: step.envId,
          action: nearest(step),
        });
      const delivered = step.info.completed as number;
      check(
        reasons,
        mentions(answer, delivered, 0),
        `answer lacks the ${delivered} parts delivered`,
      );
      return verdict(reasons);
    },
  },
  {
    id: "queue-dataset",
    policy: FULL,
    prompt: () =>
      "In the open production line, record the raw-material queue's length every 15 minutes and add a statistic for its time-averaged length, then run a 24-hour day (3 replications, no warm-up) and tell me the average queue length and the longest the queue got at any sample.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      let rev = (await call("project_info")).revision;
      await call("results_dataset_set", {
        expectedRevision: rev,
        dataset: {
          id: "raw_queue",
          name: "Raw queue",
          expr: 'contents("q_raw")',
          sample: { kind: "interval", every: { value: 15, unit: "min" } },
        },
      });
      rev = (await call("project_info")).revision;
      await call("results_statistic_set", {
        expectedRevision: rev,
        statistic: {
          kind: "level",
          id: "raw_queue",
          name: "Raw queue",
          value: 'contents("q_raw")',
        },
      });
      const run = await call("simulation_start", {
        wait: true,
        replications: 3,
        seed: 1,
        horizon: SHORT,
        warmup: { value: 0, unit: "s" },
      });
      const got = await call("results_get", { runId: run.runId, responseFormat: "concise" });
      const series = await call("results_series", {
        runId: run.runId,
        series: { kind: "dataset", datasetId: "raw_queue" },
      });
      const peak = Math.max(...series.points.map((p: { mean: number }) => p.mean));
      return `Average raw queue length: ${got.statistics.raw_queue.mean.mean} parts. Highest sampled mean across replications: ${peak.toFixed(2)} parts.`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const model = session.requireDoc().files.project.model;
      const dataset = model.datasets?.find(
        (d) =>
          d.expr.replaceAll(" ", "").includes('contents("q_raw")') && d.sample.kind === "interval",
      );
      check(reasons, dataset !== undefined, "no interval dataset of the raw queue's contents");
      const level = model.statistics?.find(
        (x) => x.kind === "level" && x.value.replaceAll(" ", "").includes('contents("q_raw")'),
      );
      check(reasons, level !== undefined, "no level statistic of the raw queue's contents");
      const run = session.memoryRuns().at(-1);
      if (run === undefined || dataset === undefined || level === undefined) {
        reasons.push("no run with the dataset and statistic");
        return verdict(reasons);
      }
      // The time-weighted level of a queue's contents is the queue's own occupancy metric.
      const occupancy = run.summary.metrics["object.q_raw.occupancyMean"] as { mean: number };
      const recorded = run.summary.metrics[`statistic.${level.id}.mean`] as { mean: number };
      check(
        reasons,
        recorded !== undefined &&
          Math.abs(recorded.mean - occupancy.mean) <= 1e-9 * (1 + occupancy.mean),
        "the statistic does not match the queue's occupancy",
      );
      check(
        reasons,
        mentions(answer, occupancy.mean, 0.02),
        `answer lacks the average queue length (${occupancy.mean.toFixed(3)})`,
      );
      const series = await gui(session, "results.series", {
        runId: run.runId,
        series: { kind: "dataset", datasetId: dataset.id },
      });
      const peak = Math.max(...series.points.map((p: { mean: number }) => p.mean));
      check(
        reasons,
        mentions(answer, peak, 0.02),
        `answer lacks the sampled peak (${peak.toFixed(2)})`,
      );
      return verdict(reasons);
    },
  },
  {
    id: "rack-before-conveyor",
    policy: FULL,
    prompt: () =>
      "In the open production line, store cut parts in a rack before they go on 'Conveyor to assembly': one aisle of ten 1.5 m bays and four 1.5 m levels, a 3 m aisle and 1 m deep shelves, one stacker crane at 2 m/s along the aisle and 0.5 m/s up that moves both ways at once, putting each part in the nearest free slot and sending out the one stored longest. Make sure the model still validates.",
    setup: async ({ session }) => {
      await gui(session, "sample.open", { name: "production-line" });
    },
    solve: async (call) => {
      const info = await call("project_info");
      const m = (value: number) => ({ value, unit: "m" });
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [
          {
            op: "add_object",
            object: {
              id: "rack",
              kind: "Rack",
              name: "Rack",
              structure: {
                kind: "rack",
                aisles: 1,
                bays: 10,
                levels: 4,
                bayWidth: m(1.5),
                levelHeight: m(1.5),
                aisleWidth: m(3),
                faceDepth: m(1),
              },
              handling: {
                horizontal: { value: 2, unit: "m/s" },
                vertical: { value: 0.5, unit: "m/s" },
                motion: "simultaneous",
              },
              putAway: { kind: "nearest" },
              pick: { kind: "fifo" },
            },
          },
          { op: "disconnect", from: "proc_cutting", to: "conv_to_assembly" },
          { op: "connect", from: "proc_cutting", to: "rack" },
          { op: "connect", from: "rack", to: "conv_to_assembly" },
        ],
      });
      const v = await call("model_validate");
      return `Added a 1-aisle, 10-bay, 4-level rack between Cutting and the conveyor; validation ok: ${v.ok}.`;
    },
    verify: async ({ session }) => {
      const reasons: string[] = [];
      const rack = objects(session).find((o) => o.kind === "rack");
      check(reasons, rack !== undefined, "no rack in the model");
      if (rack?.kind === "rack") {
        const s = rack.structure;
        check(
          reasons,
          s.kind === "rack" && s.aisles === 1 && s.bays === 10 && s.levels === 4,
          "the rack is not one aisle of 10 bays and 4 levels",
        );
        check(
          reasons,
          s.kind === "rack" && s.bayWidth.value === 1.5 && s.levelHeight.value === 1.5,
          "bays and levels are not 1.5 m",
        );
        const h = rack.handling;
        check(
          reasons,
          h.units === 1 && h.horizontal.value === 2 && h.vertical.value === 0.5,
          "the stacker crane is not one unit at 2 and 0.5 m/s",
        );
        check(reasons, h.motion === "simultaneous", "the crane does not move both ways at once");
        check(
          reasons,
          rack.putAway.kind === "nearest" && rack.pick.kind === "fifo",
          "put-away is not nearest free or retrieval not first stored",
        );
        const conns = session.requireDoc().files.project.model.connections;
        const has = (from: string, to: string) => conns.some((c) => c.from === from && c.to === to);
        check(
          reasons,
          has("proc_cutting", rack.id) && has(rack.id, "conv_to_assembly"),
          "the rack is not between Cutting and the conveyor",
        );
      }
      const v = await gui(session, "model.validate");
      check(reasons, v.ok === true, "model does not validate");
      return verdict(reasons);
    },
  },
  {
    id: "syrup-buffer-tank",
    policy: FULL,
    prompt: () =>
      "Model a syrup buffer: an unlimited syrup supply feeds a 2,000 L tank (empty at the start) through an inlet valve that passes up to 5 L/s, and the tank feeds the bottling line (a bulk drain) through a pipe of 4 L/s. When the tank reaches 1,800 L the inlet valve closes; when it falls to 200 L it opens again. Run it for one hour and tell me how many litres the bottling line took.",
    setup: async ({ session }) => {
      await gui(session, "project.new", { name: "Syrup" });
    },
    solve: async (call) => {
      const info = await call("project_info");
      const L = (value: number) => ({ value, unit: "L" });
      const lps = (value: number) => ({ value, unit: "L/s" });
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [
          {
            op: "add_object",
            object: { id: "syrup", kind: "Bulk supply", name: "Syrup", product: "syrup" },
          },
          {
            op: "add_object",
            object: { id: "inlet", kind: "Valve", name: "Inlet", maxRate: lps(5) },
          },
          {
            op: "add_object",
            object: {
              id: "buffer",
              kind: "Tank",
              name: "Buffer",
              capacity: L(2000),
              thresholds: [
                { kind: "high", level: L(1800), actions: [{ valve: "inlet", opening: 0 }] },
                { kind: "low", level: L(200), actions: [{ valve: "inlet", opening: 1 }] },
              ],
            },
          },
          {
            op: "add_object",
            object: { id: "feed", kind: "Pipe", name: "Line feed", maxRate: lps(4) },
          },
          { op: "add_object", object: { id: "line", kind: "Bulk drain", name: "Bottling" } },
          { op: "connect", from: "syrup", to: "inlet" },
          { op: "connect", from: "inlet", to: "buffer" },
          { op: "connect", from: "buffer", to: "feed" },
          { op: "connect", from: "feed", to: "line" },
        ],
      });
      const run = await call("simulation_start", {
        horizon: { value: 1, unit: "h" },
        replications: 1,
        wait: true,
      });
      const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
      const took = r.objects.find((o: Json) => o.id === "line").metrics.amountIn;
      return `The bottling line took ${took.mean} ${took.unit} in the hour.`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const model = session.requireDoc().files.project.model;
      const tank = model.objects.find((o) => o.kind === "tank");
      check(reasons, tank?.kind === "tank" && tank.capacity.value === 2000, "no 2,000 L tank");
      if (tank?.kind === "tank") {
        const at = (kind: "high" | "low", level: number, opening: number) =>
          tank.thresholds.some(
            (t) =>
              t.kind === kind &&
              "level" in t &&
              t.level.value === level &&
              t.actions.some((a) => a.opening === opening),
          );
        check(
          reasons,
          at("high", 1800, 0) && at("low", 200, 1),
          "the tank does not close its inlet at 1,800 L and open it at 200 L",
        );
      }
      check(
        reasons,
        model.objects.some((o) => o.kind === "bulkDrain") &&
          model.objects.some((o) => o.kind === "valve"),
        "no inlet valve or bottling drain",
      );
      const run = runsOf(session, "baseline", 1).at(-1);
      check(reasons, run !== undefined, "no run of the syrup model");
      // The tank never runs dry (it cycles between 200 and 1,800 L), so the line takes its
      // full 4 L/s for 3,600 s: 14,400 L.
      check(reasons, mentions(answer, 14_400, 0.001), "answer lacks the 14,400 L the line took");
      return verdict(reasons);
    },
  },
  {
    id: "rail-longer-train",
    policy: FULL,
    prompt: () =>
      "Parts pile up at the rail loading dock in the open model. Give the shuttle train 6 cars instead of 2, run one replication of 8 hours and tell me how many parts reached the warehouse.",
    setup: async ({ session }) => {
      await gui(session, "project.new", { name: "Rail shuttle" });
      await gui(session, "model.apply", {
        expectedRevision: session.revision,
        ops: [
          { op: "add_entity_type", entityType: { id: "part", name: "Part" } },
          {
            op: "add_object",
            object: {
              kind: "railYard",
              id: "yard",
              name: "Yard",
              nodes: [
                { id: "dock", x: 0, y: 0 },
                { id: "a", x: 150, y: 0 },
                { id: "b", x: 1150, y: 0 },
                { id: "far", x: 1300, y: 0 },
              ],
              tracks: [
                { id: "load", from: "dock", to: "a" },
                { id: "main", from: "a", to: "b" },
                { id: "unload", from: "b", to: "far" },
              ],
            },
          },
          {
            op: "add_object",
            object: {
              kind: "source",
              id: "src",
              name: "Parts",
              entityType: "part",
              interarrival: { kind: "exponential", mean: 30, unit: "s" },
            },
          },
          {
            op: "add_object",
            object: {
              kind: "railTransport",
              id: "carry",
              name: "Loading dock",
              yard: "yard",
              loadTrack: "load",
              unloadTrack: "unload",
              loadTime: { kind: "constant", value: 10, unit: "s" },
            },
          },
          {
            op: "add_object",
            object: {
              kind: "train",
              id: "shuttle",
              name: "Shuttle",
              yard: "yard",
              locomotive: {
                speed: { value: 10, unit: "m/s" },
                acceleration: { value: 0.5, unit: "m/s2" },
                deceleration: { value: 1, unit: "m/s2" },
              },
              cars: [{ count: 2, capacity: 4 }],
              start: { track: "load", facing: "a" },
              itinerary: [
                { kind: "load", transport: "carry", until: "available" },
                { kind: "unload", transport: "carry" },
              ],
              repeat: true,
            },
          },
          { op: "add_object", object: { kind: "sink", id: "out", name: "Warehouse" } },
          { op: "connect", from: "src", to: "carry" },
          { op: "connect", from: "carry", to: "out" },
        ],
      });
    },
    solve: async (call) => {
      const info = await call("project_info");
      const train = await call("model_get_object", { id: "shuttle" });
      const cars = train.object.cars.map((c: Json) => ({ ...c, count: 6 }));
      await call("model_apply", {
        expectedRevision: info.revision,
        ops: [{ op: "update_object", id: "shuttle", changes: { cars } }],
      });
      const run = await call("simulation_start", {
        replications: 1,
        horizon: { value: 8, unit: "h" },
        wait: true,
      });
      const r = await call("results_get", { runId: run.runId, responseFormat: "concise" });
      return `${r.system.completions.mean} parts reached the warehouse.`;
    },
    verify: async ({ session }, answer) => {
      const reasons: string[] = [];
      const cars = (object(session, "shuttle")?.cars ?? []) as { count: number }[];
      const total = cars.reduce((n, c) => n + c.count, 0);
      check(reasons, total === 6, `the shuttle has ${total} cars, not 6`);
      const runs = session.memoryRuns();
      check(reasons, runs.length > 0, "no run of the changed model");
      const done = runs.at(-1)?.summary.metrics["system.completions"] as
        | { mean: number }
        | undefined;
      check(
        reasons,
        done !== undefined && mentions(answer, done.mean, 0),
        "answer lacks the parts delivered",
      );
      return verdict(reasons);
    },
  },
];

/** The free vehicle with the shortest empty drive to the pickup; the first one when none is free. */
function nearest(step: Json): number {
  const options = step.observation.options as {
    canAccept: boolean;
    travelSeconds: number | null;
  }[];
  let best = 0;
  let bestTime = Number.POSITIVE_INFINITY;
  for (const [i, o] of options.entries())
    if (o.canAccept && o.travelSeconds !== null && o.travelSeconds < bestTime) {
      best = i;
      bestTime = o.travelSeconds;
    }
  return best;
}

export function taskDir(): string {
  return mkdtempSync(join(tmpdir(), "torvel-eval-"));
}
