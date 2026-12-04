import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { buildCommit, type CatalogEntry, VERSION } from "@torvel/commands";
import {
  type AgentIdentity,
  type CommandBackend,
  type CommandCaller,
  fetchCatalog,
  fetchIdentity,
} from "./backend.ts";
import { type CallContext, callTool, type InFlight, WAIT_LIMIT_MS } from "./calls.ts";
import { CORE_TOOLS, instructions, selectionLine, type Toolset } from "./instructions.ts";
import { META_TOOLS, type MetaContext, unknownTool } from "./meta.ts";
import { getPrompt, promptList } from "./prompts.ts";
import { RESOURCE_TEMPLATES, RESOURCES, readResource } from "./resources.ts";
import {
  agentCommands,
  toolAnnotations,
  toolDescription,
  toolInputSchema,
  toolName,
  toolNamer,
  toolOutputSchema,
} from "./tools.ts";

export interface McpOptions {
  /** Runs the tools. The session decides the agent's identity and scopes (session.whoami). */
  readonly backend: CommandBackend;
  /**
   * Which tools are listed: "core" (default) lists a handful plus find_commands
   * and call_command; "all" lists every command. Unlisted tools still answer.
   */
  readonly toolset?: Toolset;
  /** How long a `wait: true` call follows its job before answering still_running. */
  readonly waitLimitMs?: number;
}

interface Connection {
  readonly caller: CommandCaller;
  readonly identity: AgentIdentity;
  readonly tools: Map<string, CatalogEntry>;
  readonly rename: (text: string) => string;
  /** Command name for a tool name; other names pass through. */
  readonly commandOf: (name: string) => string;
  readonly inFlight: InFlight;
}

/** Tools whose replies carry no selection line: polls that run in a loop. */
const NO_SELECTION = new Set(["job.status"]);

/** An MCP server whose tools, resources and prompts are generated from the command registry. */
export async function createMcpServer(options: McpOptions): Promise<Server> {
  const toolset = options.toolset ?? "core";
  const waitLimitMs = options.waitLimitMs ?? WAIT_LIMIT_MS;
  const server = new Server(
    { name: "torvel", version: VERSION },
    {
      capabilities: { tools: {}, resources: {}, prompts: {} },
      instructions: instructions({ toolset, backend: options.backend.describe(), waitLimitMs }),
    },
  );
  // Made on the first request, once the client has said who it is. A failed attempt (the server
  // was unreachable) is forgotten, so the next request tries again instead of failing forever.
  let connected: Promise<Connection> | null = null;
  const connection = () => {
    if (connected !== null) return connected;
    const attempt = (async (): Promise<Connection> => {
      const caller = options.backend.forClient(server.getClientVersion()?.name);
      const [identity, catalog] = await Promise.all([fetchIdentity(caller), fetchCatalog(caller)]);
      const commands = agentCommands(catalog);
      const tools = new Map(commands.map((c) => [toolName(c.name), c]));
      const rename = toolNamer(catalog.map((c) => c.name));
      const commandOf = (name: string) => tools.get(name)?.name ?? name;
      return { caller, identity, tools, rename, commandOf, inFlight: new Map() };
    })();
    connected = attempt;
    attempt.catch(() => {
      if (connected === attempt) connected = null;
    });
    return attempt;
  };
  const listed = (name: string) =>
    toolset === "all" || (CORE_TOOLS as readonly string[]).includes(name);

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { identity, tools, rename } = await connection();
    return {
      tools: [
        ...META_TOOLS.filter((t) => listed(t.name)).map((t) => ({
          name: t.name,
          title: t.title,
          description: rename(t.description),
          inputSchema: t.inputSchema,
          annotations: t.annotations,
        })),
        ...[...tools.entries()]
          .filter(([name]) => listed(name))
          .map(([name, entry]) => ({
            name,
            title: entry.title,
            description: toolDescription(entry, identity, rename),
            inputSchema: toolInputSchema(entry, rename, toolset),
            outputSchema: toolOutputSchema(entry),
            annotations: toolAnnotations(entry),
          })),
      ],
    };
  });

  /** What the user has selected in the app, as one more text block; nothing when empty. */
  const withSelection = async (
    caller: CommandCaller,
    result: CallToolResult,
  ): Promise<CallToolResult> => {
    const r = await caller.call("workspace.get", {});
    if (!r.ok) return result;
    const selected = (r.output as { selected?: { id: string; name: string | null }[] }).selected;
    const line = selectionLine(selected ?? []);
    return line === null
      ? result
      : { ...result, content: [...result.content, { type: "text", text: line }] };
  };

  /** Replies from this MCP process itself, next to the session's own version. */
  const versionLine = () =>
    `This MCP server: Torvel ${VERSION} (commit ${buildCommit()}). ${options.backend.describe()}`;

  server.setRequestHandler(
    CallToolRequestSchema,
    async (request, extra): Promise<CallToolResult> => {
      const { caller, identity, tools, rename, commandOf, inFlight } = await connection();
      const token = request.params._meta?.progressToken;
      let step = 0;
      const progress = async (message: string, completed?: number, total?: number) => {
        if (token === undefined) return;
        // Progress must increase on every notification, even for repeated messages.
        step = Math.max(step + 1e-3, completed ?? step + 1e-3);
        await extra.sendNotification({
          method: "notifications/progress",
          params: {
            progressToken: token,
            progress: step,
            ...(total === undefined ? {} : { total }),
            message,
          },
        });
      };
      const ctx: CallContext = {
        caller,
        identity,
        rename,
        signal: extra.signal,
        progress,
        waitLimitMs,
        inFlight,
      };
      // Polls and "try again later" errors carry no selection line: they run in loops.
      let quiet = false;
      const run = async (entry: CatalogEntry, args: Record<string, unknown>) => {
        // Agents see tool names everywhere, so catalog_list takes one as `name` too.
        const input =
          entry.name === "catalog.list" && typeof args.name === "string"
            ? { ...args, name: commandOf(args.name) }
            : args;
        const result = await callTool(entry, input, ctx);
        quiet =
          NO_SELECTION.has(entry.name) ||
          (result.isError === true && JSON.stringify(result.content).includes("retry_later"));
        return entry.name === "system.version" && !result.isError
          ? {
              ...result,
              content: [...result.content, { type: "text" as const, text: versionLine() }],
            }
          : result;
      };
      const args = request.params.arguments ?? {};
      const meta = META_TOOLS.find((t) => t.name === request.params.name);
      const entry = tools.get(request.params.name);
      const result = meta
        ? await meta.call(args, { tools, rename, run } satisfies MetaContext)
        : entry
          ? await run(entry, args)
          : unknownTool(
              request.params.name,
              [...META_TOOLS.map((t) => t.name), ...tools.keys()],
              rename,
            );
      return quiet ? result : withSelection(caller, result);
    },
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: RESOURCES.map(({ uri, name, title, mimeType }) => ({ uri, name, title, mimeType })),
  }));

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: RESOURCE_TEMPLATES.map((t) => ({ ...t })),
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { caller, commandOf } = await connection();
    return readResource(caller, request.params.uri, commandOf);
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: promptList() }));

  server.setRequestHandler(GetPromptRequestSchema, async (request) =>
    getPrompt(request.params.name, request.params.arguments ?? {}),
  );

  return server;
}
