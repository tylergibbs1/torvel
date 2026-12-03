import { z } from "zod";
import type { Command } from "./command.ts";
import type { Session } from "./session.ts";

export const CatalogEntry = z
  .object({
    name: z.string(),
    title: z.string(),
    use: z.string(),
    description: z.string(),
    scope: z.enum(["read", "write", "run", "export"]),
    label: z.string(),
    icon: z.string(),
    toolbar: z.object({ group: z.string(), order: z.number() }).strict().nullable(),
    key: z.string().nullable(),
    undoable: z.boolean(),
    revisioned: z.boolean(),
    actors: z.array(z.string()).nullable(),
    /** Whether it can run right now, with the reason when not. */
    enabled: z.object({ ok: z.boolean(), reason: z.string().nullable() }).strict(),
    inputSchema: z.record(z.string(), z.unknown()),
    outputSchema: z.record(z.string(), z.unknown()),
    examples: z.array(z.object({ title: z.string(), input: z.unknown() }).strict()),
  })
  .strict();
export type CatalogEntry = z.infer<typeof CatalogEntry>;

const schemas = new WeakMap<
  Command,
  { input: Record<string, unknown>; output: Record<string, unknown> }
>();

/** JSON Schema (draft 2020-12) of a command's input and output, computed once. */
export function commandSchemas(command: Command) {
  let s = schemas.get(command);
  if (!s) {
    const json = (schema: z.ZodType, io: "input" | "output") =>
      z.toJSONSchema(schema, { io, unrepresentable: "any" }) as Record<string, unknown>;
    s = { input: json(command.input, "input"), output: json(command.output, "output") };
    schemas.set(command, s);
  }
  return s;
}

export function catalogEntry(command: Command, session: Session): CatalogEntry {
  const enabled = command.enabled(session);
  const { input, output } = commandSchemas(command);
  return {
    name: command.name,
    title: command.title,
    use: command.use,
    description: command.description,
    scope: command.scope,
    label: command.ui.label,
    icon: command.ui.icon,
    toolbar: command.ui.toolbar ?? null,
    key: command.ui.key ?? null,
    undoable: command.undoable,
    revisioned: command.revisioned,
    actors: command.actors ? [...command.actors] : null,
    enabled: { ok: enabled.ok, reason: enabled.ok ? null : enabled.reason },
    inputSchema: input,
    outputSchema: output,
    examples: command.examples.map((e) => ({ title: e.title, input: e.input })),
  };
}
