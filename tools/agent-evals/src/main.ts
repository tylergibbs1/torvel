import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { createMcpServer } from "@torvel/mcp";
import {
  measureDefinitions,
  report,
  runLive,
  runScripted,
  type ServerFactory,
  type TaskResult,
} from "./harness.ts";
import { TASKS } from "./tasks.ts";

const USAGE = `node tools/agent-evals/src/main.ts [options]
  --mode live|scripted|definitions
                         live drives the MCP tools with Claude (needs ANTHROPIC_API_KEY);
                         scripted runs each task's scripted solution (default without a key);
                         definitions counts the tokens of the tool listing and instructions
  --tasks a,b            only these task ids
  --model <id>           default claude-sonnet-5-5
  --concurrency <n>      tasks at once (default 4)
  --server <module>      module exporting createMcpServer, to measure another tool surface
  --toolset core|all     which tools the server lists (default core)
  --out <file.json>      write the full results`;

const { values } = parseArgs({
  options: {
    mode: { type: "string" },
    tasks: { type: "string" },
    model: { type: "string", default: "claude-sonnet-5-5" },
    concurrency: { type: "string", default: "4" },
    server: { type: "string" },
    toolset: { type: "string", default: "core" },
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
});
if (values.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}

const hasKey = Boolean(process.env.ANTHROPIC_API_KEY);
const mode = values.mode ?? (hasKey ? "live" : "scripted");
if (mode !== "live" && mode !== "scripted" && mode !== "definitions")
  throw new Error(`--mode must be live, scripted or definitions`);
if (mode !== "scripted" && !hasKey)
  throw new Error(`--mode ${mode} needs ANTHROPIC_API_KEY in the environment`);

if (values.toolset !== "core" && values.toolset !== "all") {
  throw new Error("--toolset must be core or all");
}
const toolset = values.toolset;
const base: ServerFactory = values.server
  ? (
      (await import(new URL(values.server, `file://${process.cwd()}/`).href)) as {
        createMcpServer: ServerFactory;
      }
    ).createMcpServer
  : createMcpServer;
const factory: ServerFactory = (options) => base({ ...options, toolset });

if (mode === "definitions") {
  const measured = await measureDefinitions(factory, new Anthropic(), values.model);
  process.stdout.write(`${JSON.stringify(measured, null, 2)}\n`);
  process.exit(0);
}

const wanted = values.tasks?.split(",");
const tasks = TASKS.filter((t) => wanted === undefined || wanted.includes(t.id));
const anthropic = mode === "live" ? new Anthropic() : null;

const results: TaskResult[] = [];
const queue = [...tasks];
await Promise.all(
  Array.from({ length: Number(values.concurrency) }, async () => {
    for (let task = queue.shift(); task; task = queue.shift()) {
      const r = anthropic
        ? await runLive(task, factory, anthropic, { model: values.model, maxTurns: 30 })
        : await runScripted(task, factory);
      process.stderr.write(
        `${r.verdict.pass ? "PASS" : "FAIL"} ${r.id} (${r.calls.length} calls)${r.verdict.pass ? "" : `: ${r.verdict.reasons.join("; ")}${r.error ? ` [${r.error}]` : ""}`}\n`,
      );
      results.push(r);
    }
  }),
);
results.sort(
  (a, b) => tasks.findIndex((t) => t.id === a.id) - tasks.findIndex((t) => t.id === b.id),
);
const summary = { mode, model: mode === "live" ? values.model : null, ...report(results) };
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
if (values.out) await writeFile(values.out, JSON.stringify({ summary, results }, null, 2));
process.exit(summary.passed === summary.tasks ? 0 : 1);
