import { z } from "zod";

/** Who issued a command. Recorded in the audit log and used to pick a permission policy. */
export type Actor =
  | { readonly kind: "gui" }
  | { readonly kind: "cli" }
  | { readonly kind: "mcp"; readonly client: string };
export type ActorKind = Actor["kind"];

const CLIENT = /^[A-Za-z0-9._-]{1,64}$/;

/** Wire form: `gui`, `cli` or `mcp:<client>`. */
export const ActorLabel = z
  .string()
  .refine((s) => s === "gui" || s === "cli" || (s.startsWith("mcp:") && CLIENT.test(s.slice(4))), {
    message: 'Actor must be "gui", "cli" or "mcp:<client>" (client: letters, digits, . _ -)',
  });

export function parseActor(label: string): Actor {
  const s = ActorLabel.parse(label);
  if (s === "gui" || s === "cli") return { kind: s };
  return { kind: "mcp", client: s.slice(4) };
}

export function actorLabel(actor: Actor): string {
  return actor.kind === "mcp" ? `mcp:${actor.client}` : actor.kind;
}

/** Normalizes an arbitrary MCP client name into a valid actor client id. */
export function mcpActor(clientName: string | undefined): Actor {
  const cleaned = (clientName ?? "agent").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64);
  return { kind: "mcp", client: cleaned === "" ? "agent" : cleaned };
}
