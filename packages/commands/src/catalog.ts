import { ICON_NAMES } from "@torvel/contracts";
import { z } from "zod";
import type { Command } from "./command.ts";

const Annotations = z
  .object({
    readOnly: z.boolean(),
    destructive: z.boolean(),
    idempotent: z.boolean(),
    openWorld: z.boolean(),
  })
  .strict();

import type { Session } from "./session.ts";

export const CatalogEntry = z
  .object({
    name: z.string(),
    title: z.string(),
    use: z.string(),
    description: z.string(),
    scope: z.enum(["read", "write", "run", "export"]),
    label: z.string(),
    icon: z.enum(ICON_NAMES),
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
    annotations: Annotations,
    /** Input values agents get for omitted fields (MCP applies them; the GUI keeps schema defaults). */
    agentDefaults: z.record(z.string(), z.unknown()),
    /** For a command that starts a job: the command that cancels it. */
    job: z
      .object({ cancel: z.literal("job.cancel") })
      .strict()
      .nullable(),
    /** "image": the output's `image` is a picture an MCP client receives as an image block. */
    media: z.enum(["image"]).nullable(),
  })
  .strict();
export type CatalogEntry = z.infer<typeof CatalogEntry>;

/** The catalog's concise form: enough to pick a command, without schemas (about 5% of the size). */
export const CatalogSummary = CatalogEntry.pick({
  name: true,
  title: true,
  use: true,
  scope: true,
  annotations: true,
  enabled: true,
});
export type CatalogSummary = z.infer<typeof CatalogSummary>;

export function catalogSummary(e: CatalogEntry): CatalogSummary {
  const { name, title, use, scope, annotations, enabled } = e;
  return { name, title, use, scope, annotations, enabled };
}

/**
 * How a schema used in several places is written: `inline` repeats it (tool definitions, which
 * cut deep parts by size), `ref` writes it once under `$defs` (one command's full entry, which
 * would otherwise repeat every distribution and object kind).
 */
export type SchemaReuse = "inline" | "ref";

type Schemas = { input: Record<string, unknown>; output: Record<string, unknown> };
const schemas: Record<SchemaReuse, WeakMap<Command, Schemas>> = {
  inline: new WeakMap(),
  ref: new WeakMap(),
};

/** JSON Schema (draft 2020-12) of a command's input and output, computed once. */
export function commandSchemas(command: Command, reused: SchemaReuse = "inline"): Schemas {
  let s = schemas[reused].get(command);
  if (!s) {
    const json = (schema: z.ZodType, io: "input" | "output") =>
      z.toJSONSchema(schema, { io, unrepresentable: "any", reused }) as Record<string, unknown>;
    s = { input: json(command.input, "input"), output: json(command.output, "output") };
    schemas[reused].set(command, s);
  }
  return s;
}

export function catalogEntry(
  command: Command,
  session: Session,
  reused: SchemaReuse = "inline",
): CatalogEntry {
  const enabled = command.enabled(session);
  const { input, output } = commandSchemas(command, reused);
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
    annotations: { ...command.annotations },
    agentDefaults: { ...command.agentDefaults },
    job: command.job ? { cancel: command.job.cancel } : null,
    media: command.media,
  };
}
