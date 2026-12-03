import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { CatalogEntry } from "@unbuilt/commands";
import type { ErrorInfo } from "@unbuilt/contracts";
import {
  type AgentIdentity,
  type CommandBackend,
  type CommandCaller,
  fetchCatalog,
  fetchIdentity,
} from "./backend.ts";
import {
  agentCommands,
  toolAnnotations,
  toolDescription,
  toolName,
  toolOutputSchema,
} from "./tools.ts";

export interface McpOptions {
  /** Runs the tools. The session decides the agent's identity and scopes (session.whoami). */
  readonly backend: CommandBackend;
  readonly version?: string;
}

const INSTRUCTIONS = `Unbuilt is a discrete-event simulation workbench for factories and warehouses. Every tool is a typed command shared with the GUI and CLI.
Start with session_whoami to see which scopes you hold. Typical flow: project_info or model_inspect to see the model and its revision; model_get_object for details; model_diff to preview edits, then model_apply with expectedRevision (one undoable step; on "conflict", re-read and retry); scenario_create for alternatives instead of editing the baseline; simulation_start (wait: true) then results_get; experiment_run to compare scenarios with confidence intervals; results_export for reports.
Errors carry a code (invalid_input, conflict, permission_denied, validation_failed, no_project, ...). Object kinds accept AnyLogic names (Service, SelectOutput, MoveTo, ...). Durations are {value, unit} with unit ms|s|min|h.`;

const RESOURCES = [
  {
    uri: "unbuilt://project",
    name: "project",
    title: "Open project document",
    mimeType: "application/json",
    command: "project.get",
  },
  {
    uri: "unbuilt://catalog",
    name: "catalog",
    title: "Command catalog with JSON Schemas",
    mimeType: "application/json",
    command: "catalog.list",
  },
] as const;

function errorResult(error: ErrorInfo): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error }) }] };
}

/** An MCP server whose tools and resources are generated from the command registry. */
export async function createMcpServer(options: McpOptions): Promise<Server> {
  const server = new Server(
    { name: "unbuilt", version: options.version ?? "0.1.0" },
    { capabilities: { tools: {}, resources: {} }, instructions: INSTRUCTIONS },
  );
  // Resolved on the first request, once the client has said who it is.
  let connected: Promise<{
    caller: CommandCaller;
    identity: AgentIdentity;
    tools: Map<string, CatalogEntry>;
  }> | null = null;
  const connection = () => {
    connected ??= (async () => {
      const caller = options.backend.forClient(server.getClientVersion()?.name);
      const [identity, catalog] = await Promise.all([fetchIdentity(caller), fetchCatalog(caller)]);
      const tools = new Map(agentCommands(catalog).map((c) => [toolName(c.name), c]));
      return { caller, identity, tools };
    })();
    return connected;
  };

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { identity, tools } = await connection();
    return {
      tools: [...tools.entries()].map(([name, entry]) => ({
        name,
        title: entry.title,
        description: toolDescription(entry, identity),
        inputSchema: entry.inputSchema as { type: "object"; [k: string]: unknown },
        outputSchema: toolOutputSchema(entry),
        annotations: toolAnnotations(entry),
      })),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { caller, identity, tools } = await connection();
    const entry = tools.get(request.params.name);
    if (!entry) {
      return errorResult({
        code: "unknown_command",
        message: `Unknown tool ${request.params.name}`,
      });
    }
    if (!identity.granted.has(entry.scope)) {
      return errorResult({
        code: "permission_denied",
        message: `${entry.name} needs the "${entry.scope}" scope, which ${identity.actor} was not granted. Ask the user for it (a new agent token with that scope, or --allow ${entry.scope} for a local MCP server).`,
      });
    }
    const result = await caller.call(entry.name, request.params.arguments ?? {});
    if (!result.ok) return errorResult(result.error);
    return {
      content: [{ type: "text", text: JSON.stringify(result.output) }],
      structuredContent: result.output as Record<string, unknown>,
    };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: RESOURCES.map(({ command: _c, ...r }) => r),
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const resource = RESOURCES.find((r) => r.uri === request.params.uri);
    if (!resource) throw new Error(`Unknown resource ${request.params.uri}`);
    const { caller } = await connection();
    const result = await caller.call(resource.command, {});
    const body = result.ok ? result.output : { error: result.error };
    return {
      contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: JSON.stringify(body) }],
    };
  });

  return server;
}
