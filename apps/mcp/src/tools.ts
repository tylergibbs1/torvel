import type { CatalogEntry, Scope } from "@unbuilt/commands";
import type { AgentIdentity } from "./backend.ts";

/** MCP tool name for a command: dots become underscores (`model.apply` → `model_apply`). */
export const toolName = (command: string) => command.replaceAll(".", "_");

const SCOPE_HINT: Record<Scope, string> = {
  read: "read (always allowed; changes nothing)",
  write: "write (changes the model; one undoable step; needs expectedRevision)",
  run: "run (starts simulations or experiments)",
  export: "export (produces or writes report files)",
};

/** Commands an agent can see: everything except GUI-only ones (approvals, tokens, permissions). */
export function agentCommands(catalog: readonly CatalogEntry[]): CatalogEntry[] {
  return catalog.filter((c) => c.actors === null || c.actors.includes("mcp"));
}

/** When to use the tool, what it does, its scope for this agent, and one example input. */
export function toolDescription(entry: CatalogEntry, identity: AgentIdentity): string {
  const lines = [entry.use, entry.description, "", `Scope: ${SCOPE_HINT[entry.scope]}.`];
  if (!identity.granted.has(entry.scope)) {
    lines.push(
      `Not granted to ${identity.actor}: calls fail with permission_denied. Ask the user for the "${entry.scope}" scope (a new agent token with it, or --allow ${entry.scope} for a local MCP server).`,
    );
  } else if (identity.requireApproval.has(entry.scope)) {
    lines.push("Each call waits until the user approves it in the app.");
  }
  const example = entry.examples[0];
  if (example) lines.push(`Example input: ${JSON.stringify(example.input)}`);
  return lines.join("\n");
}

export type ToolOutputSchema = { type: "object"; [key: string]: unknown };

/**
 * The command's output JSON Schema as an MCP `outputSchema`: MCP requires an
 * object root, and clients validate with a draft-07 validator, so the
 * draft-2020-12 `$schema` marker is dropped. Union outputs (`oneOf`/`anyOf`
 * of objects) get the object root they already imply.
 */
export function toolOutputSchema(entry: CatalogEntry): ToolOutputSchema {
  const { $schema: _draft, ...schema } = entry.outputSchema;
  return { ...schema, type: "object" };
}

export function toolAnnotations(entry: CatalogEntry) {
  return {
    title: entry.title,
    readOnlyHint: entry.scope === "read",
    destructiveHint: entry.scope === "write",
    idempotentHint: entry.scope === "read",
    openWorldHint: false,
  };
}
