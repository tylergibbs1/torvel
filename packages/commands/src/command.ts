import type { IconName } from "@torvel/contracts";
import type { ProjectFiles } from "@torvel/persistence";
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
  /** An icon the kit draws, e.g. "undo". */
  readonly icon: IconName;
  readonly toolbar?: ToolbarPlacement;
  /** Default shortcut, e.g. "Mod+Z". */
  readonly key?: string;
}

/**
 * A command that changes who may do what (approvals, agent tokens, agent
 * permissions). From the desktop GUI it runs only with a human-presence proof
 * (presence.ts), so an agent driving the window cannot approve itself.
 */
export interface PresenceRule {
  /** The object the proof must name, e.g. the approval id. Null: the command as a whole. */
  readonly target: (input: unknown) => string | null;
  /** Whether this call needs presence (e.g. only when permissions widen). */
  readonly required: (input: unknown, session: Session) => boolean;
}

export interface CommandExample {
  readonly title: string;
  readonly input: unknown;
}

/** What a non-read command does beyond its return value. MCP publishes it as tool annotations. */
export interface Effects {
  /** It may remove, replace or overwrite something (even undoably). False: it only adds. */
  readonly destructive: boolean;
  /** A repeat call with the same input has no further effect (a revisioned edit fails with `conflict`). */
  readonly idempotent: boolean;
  /** It reads or writes files outside the session (project folders, exports, CSVs). */
  readonly openWorld: boolean;
}

/** MCP `ToolAnnotations`, derived once from scope and effects so every surface agrees. */
export interface Annotations {
  readonly readOnly: boolean;
  readonly destructive: boolean;
  readonly idempotent: boolean;
  readonly openWorld: boolean;
}

/**
 * A command that starts a background job: its input has `wait` and its output
 * `jobId` and `status` (checked by the registry). Agents follow it with
 * job.status and stop it with `cancel`, so MCP can report progress and
 * honour cancellation for `wait: true` calls.
 */
export interface JobSpec {
  readonly cancel: "job.cancel";
}

/** Scope, and the effects a non-read command must declare (a read changes nothing). */
type ScopeEffects =
  | { readonly scope: "read"; readonly effects?: { readonly openWorld: boolean } }
  | { readonly scope: Exclude<Scope, "read">; readonly effects: Effects };

export function annotationsOf(scoped: ScopeEffects): Annotations {
  if (scoped.scope === "read") {
    return {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: scoped.effects?.openWorld ?? false,
    };
  }
  return { readOnly: false, ...scoped.effects };
}

/** A registry entry with its types erased; build one with `defineCommand` or `defineEdit`. */
export interface Command {
  readonly name: string;
  readonly title: string;
  /** When a caller (an agent especially) should reach for this command. */
  readonly use: string;
  readonly description: string;
  readonly scope: Scope;
  readonly annotations: Annotations;
  readonly input: z.ZodType;
  readonly output: z.ZodType;
  readonly examples: readonly CommandExample[];
  /**
   * Input values agents (MCP) get for fields they omit, where the GUI keeps
   * the schema default: e.g. `responseFormat: "concise"`.
   */
  readonly agentDefaults: Readonly<Record<string, unknown>>;
  /** Set when the command starts a background job. */
  readonly job: JobSpec | null;
  /**
   * "image": the output's `image` is a picture (view.ts `ViewImage`). MCP sends it as an image
   * block and keeps the pixels out of the text and structured result. Checked by the registry.
   */
  readonly media: "image" | null;
  /** Input carries `expectedRevision`, checked before the handler runs. */
  readonly revisioned: boolean;
  /** Commits one undo step when it succeeds. */
  readonly undoable: boolean;
  readonly ui: CommandUi;
  readonly enabled: (session: Session) => Enabled;
  /** Restricts who may call it (e.g. approvals are GUI-only). Null: anyone with the scope. */
  readonly actors: readonly ActorKind[] | null;
  /** Null: no presence check. Only `PRESENCE_COMMANDS` may set it (checked by the registry). */
  readonly presence: PresenceRule | null;
  readonly execute: (input: unknown, ctx: CommandContext) => Promise<unknown>;
  readonly preview: ((input: unknown, session: Session) => SemanticDiff) | null;
}

/** `S`: the declared input shape; `H`: the shape the handler and examples see. */
type SpecOf<S extends z.ZodRawShape, H extends z.ZodRawShape, O extends z.ZodType> = SpecBase<
  S,
  H,
  O
> &
  ScopeEffects;

interface SpecBase<S extends z.ZodRawShape, H extends z.ZodRawShape, O extends z.ZodType> {
  readonly name: `${string}.${string}`;
  readonly title: string;
  /** One sentence starting "Use ..." saying when to call it (shown to agents with the description). */
  readonly use: `Use ${string}`;
  readonly description: string;
  readonly ui: CommandUi;
  /** Default: always enabled for `defineCommand`, needs a project for `defineEdit`. */
  readonly enabled?: (session: Session) => Enabled;
  readonly input: S;
  readonly output: O;
  readonly examples: readonly { readonly title: string; readonly input: z.input<z.ZodObject<H>> }[];
  readonly agentDefaults?: Partial<z.input<z.ZodObject<H>>>;
  readonly job?: JobSpec;
  readonly media?: "image";
  readonly actors?: readonly ActorKind[];
  readonly presence?: {
    readonly target?: (input: z.output<z.ZodObject<H>>) => string | null;
    readonly required?: (input: z.output<z.ZodObject<H>>, session: Session) => boolean;
  };
  readonly handler: (
    input: z.output<z.ZodObject<H>>,
    ctx: CommandContext,
  ) => Promise<z.input<O>> | z.input<O>;
}

type Spec<S extends z.ZodRawShape, O extends z.ZodType> = SpecOf<S, S, O>;

function presenceRule<I>(
  spec:
    | {
        readonly target?: (input: I) => string | null;
        readonly required?: (input: I, session: Session) => boolean;
      }
    | undefined,
): PresenceRule | null {
  if (spec === undefined) return null;
  const { target, required } = spec;
  return {
    target: (input) => (target ? target(input as I) : null),
    required: (input, session) => (required ? required(input as I, session) : true),
  };
}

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
    annotations: annotationsOf(spec),
    input,
    output: spec.output,
    examples: spec.examples,
    agentDefaults: spec.agentDefaults ?? {},
    job: spec.job ?? null,
    media: spec.media ?? null,
    revisioned: false,
    undoable: false,
    ui: spec.ui,
    enabled: spec.enabled ?? (() => ENABLED),
    actors: spec.actors ?? null,
    presence: presenceRule(spec.presence),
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
  spec: Omit<SpecBase<S, WithRevision<S>, O>, "presence" | "job" | "media"> & {
    /** Whether it can remove or replace something (even undoably). False: it only adds. */
    readonly destructive: boolean;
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
    // A repeat with the same expectedRevision fails with `conflict`, so edits are idempotent.
    annotations: {
      readOnly: false,
      destructive: spec.destructive,
      idempotent: true,
      openWorld: false,
    },
    input,
    output: spec.output,
    examples: spec.examples,
    agentDefaults: spec.agentDefaults ?? {},
    job: null,
    media: null,
    revisioned: true,
    undoable: true,
    ui: spec.ui,
    enabled: spec.enabled ?? needsProject,
    actors: spec.actors ?? null,
    presence: null,
    execute: async (parsed, ctx) =>
      spec.handler(parsed as z.output<z.ZodObject<WithRevision<S>>>, ctx),
    preview: preview
      ? (parsed, session) => preview(parsed as z.output<z.ZodObject<WithRevision<S>>>, session)
      : null,
  };
}
