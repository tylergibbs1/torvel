import type Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { createSession } from "@torvel/commands";
import { type CommandBackend, localBackend } from "@torvel/mcp";
import {
  TASKS,
  type Task,
  type TaskContext,
  type ToolCall,
  taskDir,
  toolCaller,
  type Verdict,
} from "./tasks.ts";

/** Builds the MCP server under test; swap it to measure another tool surface. */
export type ServerFactory = (options: {
  backend: CommandBackend;
  toolset?: "core" | "all";
}) => Promise<Server>;

export interface TaskResult {
  readonly id: string;
  readonly mode: "scripted" | "live";
  readonly verdict: Verdict;
  readonly calls: readonly ToolCall[];
  readonly toolErrors: number;
  /** Characters of tool results returned to the agent. */
  readonly resultChars: number;
  readonly answer: string;
  readonly tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** Tokens of the tool definitions the agent was given (live only). */
  readonly toolDefinitionTokens: number | null;
  readonly turns: number;
  readonly ms: number;
  readonly error: string | null;
}

interface Connected {
  readonly ctx: TaskContext;
  readonly client: Client;
  readonly close: () => Promise<void>;
}

async function connect(task: Task, factory: ServerFactory): Promise<Connected> {
  const dir = taskDir();
  const { createInProcessExecutor } = await import("@torvel/experiments");
  const session = createSession({
    agentPolicy: task.policy,
    fileRoots: [dir],
    executor: createInProcessExecutor(),
  });
  const ctx = { session, dir };
  await task.setup(ctx);
  const server = await factory({ backend: localBackend(session) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "agent-eval", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    ctx,
    client,
    close: async () => {
      await client.close();
      await server.close();
      await session.dispose();
    },
  };
}

const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function summarize(
  id: string,
  mode: TaskResult["mode"],
  verdict: Verdict,
  calls: ToolCall[],
  answer: string,
  rest: Pick<TaskResult, "tokens" | "toolDefinitionTokens" | "turns" | "ms" | "error">,
): TaskResult {
  return {
    id,
    mode,
    verdict,
    calls,
    toolErrors: calls.filter((c) => c.isError).length,
    resultChars: calls.reduce((n, c) => n + c.chars, 0),
    answer,
    ...rest,
  };
}

/** Runs the task's scripted solution: proves the task is solvable with these tools. */
export async function runScripted(task: Task, factory: ServerFactory): Promise<TaskResult> {
  const started = performance.now();
  const { ctx, client, close } = await connect(task, factory);
  const calls: ToolCall[] = [];
  try {
    await client.listTools();
    const answer = await task.solve(toolCaller(client, calls), ctx);
    const verdict = await task.verify(ctx, answer, calls);
    return summarize(task.id, "scripted", verdict, calls, answer, {
      tokens: zero,
      toolDefinitionTokens: null,
      turns: calls.length,
      ms: performance.now() - started,
      error: null,
    });
  } finally {
    await close();
  }
}

type McpTool = Awaited<ReturnType<Client["listTools"]>>["tools"][number];

const anthropicTools = (mcpTools: readonly McpTool[]): Anthropic.Tool[] =>
  mcpTools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
  }));

/** Any task works: the listing does not depend on the open project. */
const TASKS_FOR_MEASURE = TASKS[0] as Task;

const SYSTEM = `You are an agent using the Torvel MCP server, a discrete-event simulation workbench, on behalf of a user. A project is already open. Complete the task with the tools, then give a short final answer with the numbers asked for. If something cannot be done, say why. Do not ask questions back; the user is not available.`;

export interface LiveOptions {
  readonly model: string;
  readonly maxTurns: number;
}

/** Runs the task with Claude driving the MCP tools, like a user's own agent would. */
export async function runLive(
  task: Task,
  factory: ServerFactory,
  anthropic: Anthropic,
  options: LiveOptions,
): Promise<TaskResult> {
  const started = performance.now();
  const { ctx, client, close } = await connect(task, factory);
  const calls: ToolCall[] = [];
  const tokens = { ...zero };
  let turns = 0;
  let answer = "";
  try {
    const { tools: mcpTools } = await client.listTools();
    const tools = anthropicTools(mcpTools);
    const definitionTokens = await anthropic.messages
      .countTokens({ model: options.model, tools, messages: [{ role: "user", content: "x" }] })
      .then((r) => r.input_tokens)
      .catch(() => null);
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: task.prompt(ctx) }];
    while (turns < options.maxTurns) {
      turns++;
      const response = await anthropic.messages.create({
        model: options.model,
        max_tokens: 16000,
        // Clients such as Claude Code put the server's instructions in the system prompt.
        system: [SYSTEM, client.getInstructions() ?? ""].join("\n\n"),
        tools,
        messages,
        cache_control: { type: "ephemeral" },
        output_config: { effort: "medium" },
      });
      tokens.input += response.usage.input_tokens;
      tokens.output += response.usage.output_tokens;
      tokens.cacheRead += response.usage.cache_read_input_tokens ?? 0;
      tokens.cacheWrite += response.usage.cache_creation_input_tokens ?? 0;
      messages.push({ role: "assistant", content: response.content });
      const uses = response.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
      );
      if (response.stop_reason !== "tool_use" || uses.length === 0) {
        answer = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
        break;
      }
      const results: Anthropic.ToolResultBlockParam[] = await Promise.all(
        uses.map(async (use) => {
          const r = await client.callTool({
            name: use.name,
            arguments: use.input as Record<string, unknown>,
          });
          const text = (r.content as { type: string; text?: string }[])
            .map((c) => c.text ?? (c.type === "resource_link" ? JSON.stringify(c) : ""))
            .join("\n");
          calls.push({
            name: use.name,
            input: use.input,
            isError: r.isError === true,
            chars: text.length,
          });
          return {
            type: "tool_result" as const,
            tool_use_id: use.id,
            content: text,
            ...(r.isError ? { is_error: true } : {}),
          };
        }),
      );
      messages.push({ role: "user", content: results });
    }
    const verdict = await task.verify(ctx, answer, calls);
    return summarize(task.id, "live", verdict, calls, answer, {
      tokens,
      toolDefinitionTokens: definitionTokens,
      turns,
      ms: performance.now() - started,
      error: null,
    });
  } catch (err) {
    return summarize(task.id, "live", { pass: false, reasons: ["harness error"] }, calls, answer, {
      tokens,
      toolDefinitionTokens: null,
      turns,
      ms: performance.now() - started,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    await close();
  }
}

/** What the tool listing and server instructions cost on every request, measured with count_tokens. */
export async function measureDefinitions(
  factory: ServerFactory,
  anthropic: Anthropic,
  model: string,
): Promise<{
  tools: number;
  definitionChars: number;
  instructionChars: number;
  toolDefinitionTokens: number;
  withInstructionsTokens: number;
}> {
  const task = TASKS_FOR_MEASURE;
  const { client, close } = await connect(task, factory);
  try {
    const { tools: mcpTools } = await client.listTools();
    const tools = anthropicTools(mcpTools);
    const instructions = client.getInstructions() ?? "";
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: "x" }];
    const [bare, withInstructions, none] = await Promise.all([
      anthropic.messages.countTokens({ model, tools, messages }),
      anthropic.messages.countTokens({ model, tools, system: instructions, messages }),
      anthropic.messages.countTokens({ model, messages }),
    ]);
    return {
      tools: tools.length,
      definitionChars: JSON.stringify(tools).length,
      instructionChars: instructions.length,
      toolDefinitionTokens: bare.input_tokens - none.input_tokens,
      withInstructionsTokens: withInstructions.input_tokens - none.input_tokens,
    };
  } finally {
    await close();
  }
}

export function report(results: readonly TaskResult[]) {
  const sum = (f: (r: TaskResult) => number) => results.reduce((n, r) => n + f(r), 0);
  return {
    tasks: results.length,
    passed: results.filter((r) => r.verdict.pass).length,
    toolCalls: sum((r) => r.calls.length),
    toolErrors: sum((r) => r.toolErrors),
    resultChars: sum((r) => r.resultChars),
    inputTokens: sum((r) => r.tokens.input + r.tokens.cacheRead + r.tokens.cacheWrite),
    outputTokens: sum((r) => r.tokens.output),
    toolDefinitionTokens:
      results.find((r) => r.toolDefinitionTokens !== null)?.toolDefinitionTokens ?? null,
    perTask: results.map((r) => ({
      id: r.id,
      pass: r.verdict.pass,
      reasons: r.verdict.reasons,
      calls: r.calls.map((c) => (c.isError ? `${c.name}!` : c.name)).join(" "),
      inputTokens: r.tokens.input + r.tokens.cacheRead + r.tokens.cacheWrite,
      outputTokens: r.tokens.output,
      resultChars: r.resultChars,
      error: r.error,
    })),
  };
}
