import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { type CatalogEntry, closest } from "@torvel/commands";
import { errorResult } from "./calls.ts";
import { signature } from "./signature.ts";
import { SKILL_NAMES, skillReference } from "./skills.ts";
import { toolName } from "./tools.ts";

/**
 * Tools the MCP server answers itself rather than forwarding one command:
 * search the registry, run any command by name, read a bundled skill. With
 * them the default listing can stay small while every command stays reachable.
 */

export interface MetaContext {
  /** Every command the agent may call, by tool name. */
  readonly tools: ReadonlyMap<string, CatalogEntry>;
  readonly rename: (text: string) => string;
  /** Runs one command as if its own tool had been called. */
  readonly run: (entry: CatalogEntry, args: Record<string, unknown>) => Promise<CallToolResult>;
}

export interface MetaTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: { type: "object"; [key: string]: unknown };
  readonly annotations: {
    readonly title: string;
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: boolean;
  };
  readonly call: (args: Record<string, unknown>, ctx: MetaContext) => Promise<CallToolResult>;
}

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const ok = (output: Record<string, unknown>): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(output) }],
  structuredContent: output,
});

const invalid = (message: string, rename: (t: string) => string) =>
  errorResult({ code: "invalid_input", message }, rename);

/** The entry for a tool name or a dotted command id, or null. */
export function lookup(tools: ReadonlyMap<string, CatalogEntry>, name: string) {
  return tools.get(name) ?? tools.get(toolName(name)) ?? null;
}

/** Unknown tool or command, naming the closest one. */
export function unknownTool(
  name: string,
  known: readonly string[],
  rename: (t: string) => string,
): CallToolResult {
  const near = closest(name, known);
  return errorResult(
    {
      code: "unknown_command",
      message: `Unknown tool or command "${name}".${near === null ? "" : ` Closest: ${near}.`}`,
    },
    rename,
  );
}

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1)
    .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));

/** How well a command matches the query words: its name counts most, then title, use, description. */
function score(entry: CatalogEntry, query: readonly string[]): number {
  const fields: [string[], number][] = [
    [words(entry.name), 4],
    [words(entry.title), 2],
    [words(entry.use), 1],
    [words(entry.description), 0.25],
  ];
  return query.reduce(
    (total, q) =>
      total +
      fields.reduce(
        (sum, [ws, weight]) =>
          sum + (ws.includes(q) ? weight : ws.some((w) => w.startsWith(q)) ? weight / 2 : 0),
        0,
      ),
    0,
  );
}

const DEFAULT_LIMIT = 6;

export const findCommands: MetaTool = {
  name: "find_commands",
  title: "Find commands",
  description: `Use to find the command for something the listed tools do not cover (scenarios, experiments, history, export, playback, CSV import, ...). Returns the best matches for the words in query, each with its tool name, when to use it, its parameters as a one-line signature (? marks optional) and an example. Run one with call_command {command, params}; catalog_list {"name": command} gives its full schema.

Effects: read-only, safe to call any time.`,
  inputSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        minLength: 1,
        description: 'What you want to do, e.g. "create scenario" or "undo last change".',
      },
      limit: { type: "integer", minimum: 1, maximum: 20, default: DEFAULT_LIMIT },
    },
    required: ["query"],
    additionalProperties: false,
  },
  annotations: { title: "Find commands", ...READ_ONLY },
  call: async (args, { tools, rename }) => {
    if (typeof args.query !== "string" || args.query.trim() === "") {
      return invalid('query: give the words to search for, e.g. "create scenario".', rename);
    }
    const limit =
      typeof args.limit === "number" && Number.isInteger(args.limit) && args.limit >= 1
        ? Math.min(args.limit, 20)
        : DEFAULT_LIMIT;
    const query = words(args.query);
    const exact = lookup(tools, args.query.trim());
    const ranked = [...tools.values()]
      .map((entry) => ({ entry, score: entry === exact ? 1e6 : score(entry, query) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    const commands = ranked.map(({ entry }) => ({
      tool: toolName(entry.name),
      title: entry.title,
      use: rename(entry.use),
      scope: entry.scope,
      readOnly: entry.annotations.readOnly,
      params: signature({
        ...entry.inputSchema,
        // Fields agents get defaults for are optional to them.
        required: (Array.isArray(entry.inputSchema.required)
          ? (entry.inputSchema.required as string[])
          : []
        ).filter((f) => !(f in entry.agentDefaults)),
      }),
      ...(entry.examples[0] === undefined ? {} : { example: entry.examples[0].input }),
    }));
    return ok({
      query: args.query,
      commands,
      next:
        commands.length === 0
          ? "No command matched; try other words, or catalog_list for every command."
          : "Run one with call_command {command, params}, or call its tool directly by name.",
    });
  },
};

export const callCommand: MetaTool = {
  name: "call_command",
  title: "Call a command",
  description: `Use to run any Torvel command by name, typically one find_commands returned. params are checked against the command's schema before anything runs (an error names the field and the closest valid name), and the call behaves exactly like the command's own tool: same scopes, approvals, progress, wait and checks.

Effects: whatever the command does; find_commands shows whether it is read-only.`,
  inputSchema: {
    type: "object",
    properties: {
      command: {
        type: "string",
        minLength: 1,
        description: 'Tool name or command id, e.g. "scenario_create" or "scenario.create".',
      },
      params: {
        type: "object",
        description: "The command's input; find_commands shows its fields.",
        default: {},
      },
    },
    required: ["command"],
    additionalProperties: false,
  },
  annotations: {
    title: "Call a command",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  call: async (args, { tools, rename, run }) => {
    if (typeof args.command !== "string" || args.command.trim() === "") {
      return invalid("command: give a tool name or command id (find_commands lists them).", rename);
    }
    const params = args.params ?? {};
    if (typeof params !== "object" || params === null || Array.isArray(params)) {
      return invalid("params: must be an object of the command's input fields.", rename);
    }
    const entry = lookup(tools, args.command.trim());
    if (entry === null) return unknownTool(args.command, [...tools.keys()], rename);
    return run(entry, params as Record<string, unknown>);
  },
};

export const skillReferenceTool: MetaTool = {
  name: "skill_reference",
  title: "Skill reference",
  description: `Use before building or changing a model, running experiments or reporting a bug: returns a bundled skill (a workflow, worked examples that Torvel's tests run, and known traps). Skills: ${SKILL_NAMES.join(", ")}. file defaults to SKILL.md; the reply lists the skill's other files.

Effects: read-only, safe to call any time.`,
  inputSchema: {
    type: "object",
    properties: {
      skill: { type: "string", enum: [...SKILL_NAMES] },
      file: { type: "string", description: 'A file the reply listed, e.g. "reference.md".' },
    },
    required: ["skill"],
    additionalProperties: false,
  },
  annotations: { title: "Skill reference", ...READ_ONLY },
  call: async (args, { rename }) => {
    const r = skillReference({
      skill: typeof args.skill === "string" ? args.skill : "",
      ...(typeof args.file === "string" ? { file: args.file } : {}),
    });
    if (!r.ok) return invalid(r.message, rename);
    return {
      content: [{ type: "text", text: r.text }],
      structuredContent: { skill: r.skill, file: r.file, files: [...r.files] },
    };
  },
};

export const META_TOOLS: readonly MetaTool[] = [findCommands, callCommand, skillReferenceTool];
