import { ModelObject, OBJECT_KINDS, type ObjectKind, resolveObjectKind } from "@torvel/contracts";
import { z } from "zod";
import type { Command } from "./command.ts";

/**
 * One command's catalog entry must fit in one agent read however many object kinds and edit ops
 * the product grows. Two things grow: a list of edits (one op per thing an edit can do) and the
 * model object union (one variant per kind). In an entry both are cut to their names, and each
 * part has its own lookup: `catalog.list {name, op}` and `catalog.list {kind}`.
 */

/** One op of an edit list: its tag, a one-line summary and its schema. */
interface OpEntry {
  readonly op: string;
  readonly summary: string;
  readonly schema: z.ZodType;
}

const OP_LISTS = new WeakMap<z.ZodType, readonly OpEntry[]>();

type OpUnion = z.ZodDiscriminatedUnion<readonly z.ZodObject<{ op: z.ZodLiteral<string> }>[], "op">;

/** A list of edits tagged by `op`, with a one-line summary for every op (required by type). */
export function opList<U extends OpUnion>(
  union: U,
  summaries: Readonly<Record<z.output<U>["op"], string>>,
) {
  const list = z.array(union).min(1).max(500);
  OP_LISTS.set(
    list,
    union.options.map((schema) => {
      const op = schema.shape.op.value as z.output<U>["op"];
      return { op, summary: summaries[op], schema };
    }),
  );
  return list;
}

function opsOf(command: Command): readonly OpEntry[] {
  if (!(command.input instanceof z.ZodObject)) return [];
  return Object.values(command.input.shape).flatMap((s) => OP_LISTS.get(s as z.ZodType) ?? []);
}

/** The ops a command's input takes, one line each; empty for a command without an edit list. */
export function opSummaries(command: Command): { op: string; summary: string }[] {
  return opsOf(command).map(({ op, summary }) => ({ op, summary }));
}

const KIND_LOOKUP = 'Each kind\'s fields: catalog.list {"kind":"<kind>"}.';

/** Writes the model object union as its kind names; every other schema as it is. */
const cutObjectKinds = (ctx: { zodSchema: unknown; jsonSchema: Record<string, unknown> }) => {
  if (ctx.zodSchema !== ModelObject) return;
  for (const key of Object.keys(ctx.jsonSchema)) delete ctx.jsonSchema[key];
  Object.assign(ctx.jsonSchema, {
    type: "object",
    required: ["kind"],
    properties: { kind: { type: "string", enum: [...OBJECT_KINDS] } },
    description: `A model object. ${KIND_LOOKUP}`,
  });
};

/** A schema as one entry writes it: shared parts once, object kinds by name. */
export const splitJson = (schema: z.ZodType, io: "input" | "output") =>
  withoutUnusedDefs(
    z.toJSONSchema(schema, {
      io,
      unrepresentable: "any",
      reused: "ref",
      override: cutObjectKinds,
    }) as Record<string, unknown>,
  );

/**
 * Drops the `$defs` nothing points to. The parts shared inside the object kinds are collected
 * before the kinds are cut to their names, so without this they would stay, one per kind.
 */
function withoutUnusedDefs(json: Record<string, unknown>): Record<string, unknown> {
  const defs = (json.$defs ?? {}) as Record<string, unknown>;
  const used = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const n of node) visit(n);
      return;
    }
    if (node === null || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string" && value.startsWith("#/$defs/")) {
        const name = value.slice("#/$defs/".length);
        if (!used.has(name)) {
          used.add(name);
          visit(defs[name]);
        }
      } else if (key !== "$defs") visit(value);
    }
  };
  visit(json);
  const kept = Object.entries(defs).filter(([name]) => used.has(name));
  const { $defs: _, ...rest } = json;
  return kept.length === 0 ? rest : { ...rest, $defs: Object.fromEntries(kept) };
}

/** The input with each edit list cut to its op names. */
export function withOpNames(command: Command): z.ZodType {
  if (!(command.input instanceof z.ZodObject)) return command.input;
  const lookup = `One edit; its fields: catalog.list {"name":"${command.name}","op":"<op>"}.`;
  const cut: Record<string, z.ZodType> = {};
  for (const [field, schema] of Object.entries(command.input.shape)) {
    const ops = OP_LISTS.get(schema as z.ZodType);
    if (!ops) continue;
    const names = ops.map((o) => o.op) as [string, ...string[]];
    cut[field] = z.array(
      z
        .object({ op: z.enum(names) })
        .loose()
        .describe(lookup),
    );
  }
  return Object.keys(cut).length === 0 ? command.input : command.input.extend(cut);
}

/** One op's schema, or null when the command has no op of that name. */
export function opSchema(command: Command, op: string) {
  const entry = opsOf(command).find((o) => o.op === op);
  if (!entry) return null;
  return { summary: entry.summary, inputSchema: splitJson(entry.schema, "input") };
}

/** One model object kind's schema (display labels and aliases accepted), or null. */
export function kindSchema(name: string) {
  const kind: ObjectKind | null = resolveObjectKind(name);
  const schema = ModelObject.options.find((o) => o.shape.kind.value === kind);
  if (kind === null || !schema) return null;
  return { kind, inputSchema: splitJson(schema, "input") };
}
