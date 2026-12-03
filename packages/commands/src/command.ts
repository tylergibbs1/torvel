import type { ProjectFiles } from "@unbuilt/persistence";
import { z } from "zod";
import type { Actor, ActorKind } from "./actor.ts";
import type { SemanticDiff } from "./diff.ts";
import type { Scope } from "./scope.ts";
import type { Session } from "./session.ts";

/** Model revision a write was prepared against. Mismatch fails with `conflict`. */
export const Revision = z.number().int().nonnegative();

export interface Committed {
  readonly revision: number;
  readonly diff: SemanticDiff;
}

export interface CommandContext {
  readonly session: Session;
  readonly actor: Actor;
  /** Records `next` as this command's single undoable transaction. Callable once. */
  readonly commit: (next: ProjectFiles) => Committed;
  /** Undoes or redoes the latest history step as this command's transaction. */
  readonly travel: (direction: "undo" | "redo") => Committed | null;
}

/** Whether a command can run now. The reason is the GUI's disabled tooltip and the CLI/MCP error. */
export type Enabled =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: "no_project" | "command_disabled";
      readonly reason: string;
    };

export const ENABLED: Enabled = { ok: true };

/** Enabled only while a project is open. */
export function needsProject(session: Session): Enabled {
  return session.document === null
    ? {
        ok: false,
        code: "no_project",
        reason: "No project is open. Use project.open, project.new or sample.open first.",
      }
    : ENABLED;
}

export interface ToolbarPlacement {
  readonly group: string;
  readonly order: number;
}

/** GUI presentation shared by toolbar, command palette, menus and shortcuts. */
export interface CommandUi {
  /** Title Case label, e.g. "Undo". */
  readonly label: string;
  /** lucide-react icon name in kebab case, e.g. "undo-2". */
  readonly icon: string;
  readonly toolbar?: ToolbarPlacement;
  /** Default shortcut, e.g. "Mod+Z". */
  readonly key?: string;
}

export interface CommandExample {
  readonly title: string;
  readonly input: unknown;
}

/** A registry entry with its types erased; build one with `defineCommand` or `defineEdit`. */
export interface Command {
  readonly name: string;
  readonly title: string;
  /** When a caller (an agent especially) should reach for this command. */
  readonly use: string;
  readonly description: string;
  readonly scope: Scope;
  readonly input: z.ZodType;
  readonly output: z.ZodType;
  readonly examples: readonly CommandExample[];
  /** Input carries `expectedRevision`, checked before the handler runs. */
  readonly revisioned: boolean;
  /** Commits one undo step when it succeeds. */
  readonly undoable: boolean;
  readonly ui: CommandUi;
  readonly enabled: (session: Session) => Enabled;
  /** Restricts who may call it (e.g. approvals are GUI-only). Null: anyone with the scope. */
  readonly actors: readonly ActorKind[] | null;
  readonly execute: (input: unknown, ctx: CommandContext) => Promise<unknown>;
  readonly preview: ((input: unknown, session: Session) => SemanticDiff) | null;
}

/** `S`: the declared input shape; `H`: the shape the handler and examples see. */
interface SpecOf<S extends z.ZodRawShape, H extends z.ZodRawShape, O extends z.ZodType> {
  readonly name: `${string}.${string}`;
  readonly title: string;
  /** One sentence starting "Use ..." saying when to call it (shown to agents with the description). */
  readonly use: `Use ${string}`;
  readonly description: string;
  readonly scope: Scope;
  readonly ui: CommandUi;
  /** Default: always enabled for `defineCommand`, needs a project for `defineEdit`. */
  readonly enabled?: (session: Session) => Enabled;
  readonly input: S;
  readonly output: O;
  readonly examples: readonly { readonly title: string; readonly input: z.input<z.ZodObject<H>> }[];
  readonly actors?: readonly ActorKind[];
  readonly handler: (
    input: z.output<z.ZodObject<H>>,
    ctx: CommandContext,
  ) => Promise<z.input<O>> | z.input<O>;
}

type Spec<S extends z.ZodRawShape, O extends z.ZodType> = SpecOf<S, S, O>;

export function defineCommand<S extends z.ZodRawShape, O extends z.ZodType>(
  spec: Spec<S, O>,
): Command {
  const input = z.object(spec.input).strict();
  return {
    name: spec.name,
    title: spec.title,
    use: spec.use,
    description: spec.description,
    scope: spec.scope,
    input,
    output: spec.output,
    examples: spec.examples,
    revisioned: false,
    undoable: false,
    ui: spec.ui,
    enabled: spec.enabled ?? (() => ENABLED),
    actors: spec.actors ?? null,
    execute: async (parsed, ctx) => spec.handler(parsed as z.output<z.ZodObject<S>>, ctx),
    preview: null,
  };
}

type WithRevision<S extends z.ZodRawShape> = S & { expectedRevision: typeof Revision };

/**
 * A write that changes the document as one undoable transaction. The input
 * gains a required `expectedRevision`, so no edit can skip the conflict check.
 */
export function defineEdit<S extends z.ZodRawShape, O extends z.ZodType>(
  spec: Omit<SpecOf<S, WithRevision<S>, O>, "scope"> & {
    readonly preview?: (
      input: z.output<z.ZodObject<WithRevision<S>>>,
      session: Session,
    ) => SemanticDiff;
  },
): Command {
  const shape = { ...spec.input, expectedRevision: Revision } as WithRevision<S>;
  const input = z.object(shape).strict();
  const preview = spec.preview;
  return {
    name: spec.name,
    title: spec.title,
    use: spec.use,
    description: `${spec.description} Requires expectedRevision (from model.inspect or project.info); fails with "conflict" if the model changed since.`,
    scope: "write",
    input,
    output: spec.output,
    examples: spec.examples,
    revisioned: true,
    undoable: true,
    ui: spec.ui,
    enabled: spec.enabled ?? needsProject,
    actors: spec.actors ?? null,
    execute: async (parsed, ctx) =>
      spec.handler(parsed as z.output<z.ZodObject<WithRevision<S>>>, ctx),
    preview: preview
      ? (parsed, session) => preview(parsed as z.output<z.ZodObject<WithRevision<S>>>, session)
      : null,
  };
}
