import { ErrorCode, McpError, type ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import { agentError, DesignSpec } from "@torvel/commands";
import type { CommandCaller } from "./backend.ts";

/**
 * Read-mostly data as MCP resources, each served by a read-scope command, so
 * a client can attach the model or a result to the conversation without the
 * agent spending a tool call. Results come back concise, like the tools.
 */

interface Served {
  readonly command: string;
  readonly input: Record<string, unknown>;
  readonly mimeType: "application/json" | "text/markdown";
}

const json = (output: unknown) => JSON.stringify(output);
/** `design.get` output → the DESIGN.md text, the same text `torvel design` prints. */
const designMarkdown = (output: unknown) => DesignSpec.parse(output).markdown;

export const RESOURCES = [
  {
    uri: "torvel://model",
    name: "model",
    title: "Model overview (objects, connections, revision)",
    mimeType: "application/json",
    serve: { command: "model.inspect", input: {}, mimeType: "application/json" },
  },
  {
    uri: "torvel://project",
    name: "project",
    title: "Open project document",
    mimeType: "application/json",
    serve: { command: "project.get", input: {}, mimeType: "application/json" },
  },
  {
    uri: "torvel://catalog",
    name: "catalog",
    title: "Command catalog (concise; torvel://commands/{name} has schemas)",
    mimeType: "application/json",
    serve: {
      command: "catalog.list",
      input: { responseFormat: "concise" },
      mimeType: "application/json",
    },
  },
  {
    uri: "torvel://design",
    name: "design",
    title: "Design system (DESIGN.md: tokens and rules)",
    mimeType: "text/markdown",
    serve: { command: "design.get", input: {}, mimeType: "text/markdown" },
  },
] as const satisfies readonly {
  uri: string;
  name: string;
  title: string;
  mimeType: string;
  serve: Served;
}[];

export const RESOURCE_TEMPLATES = [
  {
    uriTemplate: "torvel://objects/{id}",
    name: "object",
    title: "One model object with parameters, connections and issues",
    mimeType: "application/json",
  },
  {
    uriTemplate: "torvel://results/{id}",
    name: "result",
    title: "Concise results of a run (run_…) or experiment (exp_…)",
    mimeType: "application/json",
  },
  {
    uriTemplate: "torvel://commands/{name}",
    name: "command",
    title: "One command's full catalog entry with input and output schema",
    mimeType: "application/json",
  },
] as const;

/** The command serving `uri`, or null when no resource has that URI. */
function resolve(uri: string, commandOf: (name: string) => string): Served | null {
  const fixed = RESOURCES.find((r) => r.uri === uri);
  if (fixed) return fixed.serve;
  const match = /^torvel:\/\/(objects|results|commands)\/([^/?#]+)$/.exec(uri);
  if (!match) return null;
  const [, kind, raw] = match;
  const id = decodeURIComponent(raw as string);
  if (kind === "objects")
    return { command: "model.get_object", input: { id }, mimeType: "application/json" };
  if (kind === "commands")
    return {
      command: "catalog.list",
      input: { name: commandOf(id) },
      mimeType: "application/json",
    };
  const key = id.startsWith("exp_") ? "experimentId" : "runId";
  return {
    command: "results.get",
    input: { [key]: id, responseFormat: "concise" },
    mimeType: "application/json",
  };
}

/**
 * Unknown URIs and failed reads are protocol errors (-32602), never empty
 * contents. `commandOf` maps a tool name in a URI to its command name.
 */
export async function readResource(
  caller: CommandCaller,
  uri: string,
  commandOf: (name: string) => string,
): Promise<ReadResourceResult> {
  const served = resolve(uri, commandOf);
  if (served === null) throw new McpError(ErrorCode.InvalidParams, `Unknown resource ${uri}`);
  const result = await caller.call(served.command, served.input);
  if (!result.ok) {
    const e = agentError(result.error);
    throw new McpError(ErrorCode.InvalidParams, `${e.code}: ${e.message} ${e.next}`, { error: e });
  }
  const text =
    served.command === "design.get" ? designMarkdown(result.output) : json(result.output);
  return { contents: [{ uri, mimeType: served.mimeType, text }] };
}
