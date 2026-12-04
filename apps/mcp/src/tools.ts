import type { CatalogEntry } from "@torvel/commands";
import type { AgentIdentity } from "./backend.ts";
import { coreInputSchema } from "./core-schema.ts";
import type { Toolset } from "./instructions.ts";

/** MCP tool name for a command: dots become underscores (`model.apply` → `model_apply`). */
export const toolName = (command: string) => command.replaceAll(".", "_");

/**
 * Rewrites command names in registry text (descriptions, errors, next steps)
 * to the tool names an MCP agent can call, so "re-read it (model.inspect)"
 * reads "re-read it (model_inspect)". Longest names first, so `results.get`
 * never eats the start of `results.get_something`.
 */
export function toolNamer(commands: readonly string[]): (text: string) => string {
  const sorted = [...commands].sort((a, b) => b.length - a.length);
  if (sorted.length === 0) return (text) => text;
  const pattern = new RegExp(
    `(?<![\\w.])(${sorted.map((c) => c.replaceAll(".", "\\.")).join("|")})(?![\\w])`,
    "g",
  );
  return (text) => text.replace(pattern, (name) => toolName(name));
}

/** Commands an agent can see: everything except GUI-only ones (approvals, tokens, permissions). */
export function agentCommands(catalog: readonly CatalogEntry[]): CatalogEntry[] {
  return catalog.filter((c) => c.actors === null || c.actors.includes("mcp"));
}

function effectsLine(entry: CatalogEntry): string {
  const a = entry.annotations;
  if (a.readOnly) return "Effects: read-only, safe to call any time.";
  const parts: string[] = [];
  if (entry.undoable) parts.push("changes the model as one undoable step");
  else if (entry.scope === "write") parts.push("changes the session (not undoable)");
  else if (entry.scope === "run") parts.push("starts or controls simulation work");
  else parts.push("produces files");
  if (a.destructive)
    parts.push(entry.undoable ? "can remove or replace things" : "can replace or overwrite things");
  if (entry.revisioned)
    parts.push(
      "a repeat with the same expectedRevision fails with conflict instead of applying twice",
    );
  else if (a.idempotent) parts.push("repeat-safe");
  if (a.openWorld) parts.push("reads or writes files on disk");
  return `Effects: ${parts.join("; ")}.`;
}

/**
 * What it does, when to use it, its effects and scope for this agent, agent
 * defaults, how long-running calls behave, and up to two example inputs.
 */
export function toolDescription(
  entry: CatalogEntry,
  identity: AgentIdentity,
  rename: (text: string) => string = (t) => t,
): string {
  const lines = [entry.use, entry.description, "", effectsLine(entry)];
  const defaults = Object.entries(entry.agentDefaults);
  if (defaults.length > 0) {
    lines.push(
      `Defaults for agents: ${defaults.map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(", ")}${
        "responseFormat" in entry.agentDefaults
          ? ' (pass responseFormat "detailed" for everything)'
          : ""
      }.`,
    );
  }
  if (entry.job) {
    lines.push(
      `Long-running: without wait it returns a jobId at once (poll job_status). With wait: true it reports progress notifications, answers still_running if the job outlives the wait limit, and, if you cancel the call, stops the job (${toolName(entry.job.cancel)}).`,
    );
  }
  lines.push(`Scope: ${entry.scope}.`);
  if (!identity.granted.has(entry.scope)) {
    lines.push(
      `Not granted to ${identity.actor}: calls fail with permission_denied. Ask the user for the "${entry.scope}" scope (a new agent token with it, or --allow ${entry.scope} for a local MCP server).`,
    );
  } else if (identity.requireApproval.has(entry.scope)) {
    lines.push(
      "Needs the user's approval: each call waits (with progress notifications) until the user accepts or rejects it in the app.",
    );
  }
  for (const example of entry.examples.slice(0, 2)) {
    lines.push(`Example input (${example.title}): ${JSON.stringify(example.input)}`);
  }
  return rename(lines.join("\n"));
}

export type ToolSchema = { type: "object"; [key: string]: unknown };

/** Rewrites every `description` string in a JSON Schema with `rename`. */
function renameDescriptions(node: unknown, rename: (text: string) => string): unknown {
  if (Array.isArray(node)) return node.map((n) => renameDescriptions(n, rename));
  if (typeof node !== "object" || node === null) return node;
  return Object.fromEntries(
    Object.entries(node).map(([k, v]) => [
      k,
      k === "description" && typeof v === "string" ? rename(v) : renameDescriptions(v, rename),
    ]),
  );
}

/** Largest nested schema (in JSON characters) sent inline; bigger ones are summarised. */
export const NESTED_SCHEMA_BUDGET = 1500;

/**
 * Replaces schemas nested two or more `properties` levels deep that exceed
 * `budget` with a typed stub that says where the full schema is. The tool's
 * own fields and their items' fields stay exact; deep unions such as a whole
 * model object (about 20k characters in model.apply) cost thousands of tokens
 * on every request otherwise. The server still validates against the full
 * schema and its errors name the offending field.
 */
export function elideDeepSchemas(schema: unknown, command: string, budget = NESTED_SCHEMA_BUDGET) {
  const walk = (node: unknown, hops: number): unknown => {
    if (Array.isArray(node)) return node.map((n) => walk(n, hops));
    if (typeof node !== "object" || node === null) return node;
    const record = node as Record<string, unknown>;
    if (hops >= 2 && JSON.stringify(record).length > budget) {
      const type = typeof record.type === "string" ? record.type : "object";
      const said = typeof record.description === "string" ? `${record.description} ` : "";
      return {
        type,
        description: `${said}Full schema: catalog_list {"name":"${command}"}; the examples show common shapes.`,
      };
    }
    return Object.fromEntries(
      Object.entries(record).map(([k, v]) => [
        k,
        k === "properties" && typeof v === "object" && v !== null
          ? Object.fromEntries(Object.entries(v).map(([p, s]) => [p, walk(s, hops + 1)]))
          : // Shared definitions (a schema with a meta id) are referenced from deep fields. A
            // registry (metric names) grows with the product and is defined once, so its own
            // fields stay exact whatever its size; the core listing collapses it before this.
            k === "$defs" && typeof v === "object" && v !== null
            ? Object.fromEntries(
                Object.entries(v).map(([p, s]) => [p, walk(s, isRegistry(s) ? 0 : 2)]),
              )
            : walk(v, hops),
      ]),
    );
  };
  return walk(schema, 0);
}

/**
 * The command's input schema as agents see it: agent defaults replace the
 * schema defaults (MCP fills them in when omitted), deep schemas over budget
 * are summarised and descriptions name tools. In the core listing, registry
 * name lists and many-variant unions point at the catalog instead.
 */
export function toolInputSchema(
  entry: CatalogEntry,
  rename: (text: string) => string = (t) => t,
  toolset: Toolset = "all",
): ToolSchema {
  const { $schema: _draft, ...schema } = entry.inputSchema;
  const properties = { ...((schema.properties as Record<string, Record<string, unknown>>) ?? {}) };
  for (const [field, value] of Object.entries(entry.agentDefaults)) {
    if (properties[field]) properties[field] = { ...properties[field], default: value };
  }
  const full = { ...schema, properties, type: "object" } as ToolSchema;
  if (toolset !== "core")
    return renameDescriptions(elideDeepSchemas(full, entry.name), rename) as ToolSchema;
  // Registries collapse before the budget applies, so a registry that grows cannot push a schema
  // over it; many-variant unions collapse after, as they always have.
  const registries = coreInputSchema(full, entry.name, Number.POSITIVE_INFINITY);
  const listed = coreInputSchema(
    elideDeepSchemas(registries, entry.name) as ToolSchema,
    entry.name,
  );
  return renameDescriptions(listed, rename) as ToolSchema;
}

/** The call's arguments with agent defaults filled in for omitted fields. */
export function withAgentDefaults(
  entry: CatalogEntry,
  args: Record<string, unknown>,
): Record<string, unknown> {
  return { ...entry.agentDefaults, ...args };
}

/**
 * The command's output JSON Schema as an MCP `outputSchema`: MCP requires an
 * object root, and clients validate with a draft-07 validator, so the
 * draft-2020-12 `$schema` marker is dropped. Union outputs (`oneOf`/`anyOf`
 * of objects) get the object root they already imply.
 */
export function toolOutputSchema(entry: CatalogEntry): ToolSchema {
  const { $schema: _draft, ...schema } = entry.outputSchema;
  return entry.media === "image" ? withoutPixels(schema) : { ...schema, type: "object" };
}

type JsonObject = { properties?: Record<string, JsonObject>; required?: string[] } & Record<
  string,
  unknown
>;

/** An image command's output schema without `image.data`: the pixels go in an image block. */
function withoutPixels(schema: Record<string, unknown>): ToolSchema {
  const root = schema as JsonObject;
  const image = root.properties?.image;
  if (image?.properties === undefined) return { ...schema, type: "object" };
  const { data: _pixels, ...properties } = image.properties;
  const stripped = {
    ...image,
    properties,
    required: (image.required ?? []).filter((k) => k !== "data"),
  };
  return { ...schema, properties: { ...root.properties, image: stripped }, type: "object" };
}

/** MCP tool annotations: hints derived from the command's scope and declared effects. */
export function toolAnnotations(entry: CatalogEntry) {
  return {
    title: entry.title,
    readOnlyHint: entry.annotations.readOnly,
    destructiveHint: entry.annotations.destructive,
    idempotentHint: entry.annotations.idempotent,
    openWorldHint: entry.annotations.openWorld,
  };
}

const isRegistry = (s: unknown) =>
  typeof s === "object" && s !== null && (s as Record<string, unknown>)["x-registry"] === true;
