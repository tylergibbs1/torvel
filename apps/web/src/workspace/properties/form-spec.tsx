import type { ReactNode } from "react";
import type { BlockKind, BlockOfKind, ModelDocument, ObjectId } from "../../data/types.ts";
import type { Control, NumberRange } from "./controls.tsx";

/**
 * Properties forms, declared per block kind. Each field reads its value from the model
 * (fromModel) and turns an edit into a serializable command (toCommand), or says why it is
 * read-only. The panel renders these specs through one row component; it holds no per-kind logic.
 */

export type BlockPatch<K extends BlockKind> = Partial<Omit<BlockOfKind<K>, "id" | "kind">>;

export interface BlockUpdateCommand<K extends BlockKind = BlockKind> {
  command: "block.update";
  object: ObjectId;
  kind: K;
  /** Undo label, e.g. "Cutting: Delay time". */
  label: string;
  patch: BlockPatch<K>;
}

/** A field is either edited through a command, or read-only with a reason. Never neither. */
type Editing<K extends BlockKind, V> =
  | { toCommand: (value: NoInfer<V>, block: BlockOfKind<K>) => BlockPatch<K>; readOnly?: never }
  | { readOnly: (block: BlockOfKind<K>, doc: ModelDocument) => string; toCommand?: never };

export type FieldSpec<K extends BlockKind, V> = {
  id: string;
  label: () => string;
  control: Control<V>;
  fromModel: (block: BlockOfKind<K>, doc: ModelDocument) => NoInfer<V>;
  visible?: (block: BlockOfKind<K>) => boolean;
  /** A value computed from the field, shown in the helper line ("90% → Inspection"). */
  derived?: (block: BlockOfKind<K>, doc: ModelDocument) => string | undefined;
  /** What the field means, shown when nothing more specific is. */
  hint?: (block: BlockOfKind<K>, doc: ModelDocument) => string | undefined;
  /** The `assumptions` key whose status this field shows. */
  assumption?: string;
} & Editing<K, V>;

/** A field with its value type erased, so fields of different types share one list. */
export interface FormField<K extends BlockKind> {
  id: string;
  label: () => string;
  assumption: string | undefined;
  /** Option labels when the control is a segmented choice (no echo-label check). */
  segments: readonly string[];
  /** What a number field accepts; null for other controls. */
  range: NumberRange | null;
  visible(block: BlockOfKind<K>): boolean;
  derived(block: BlockOfKind<K>, doc: ModelDocument): string | undefined;
  hint(block: BlockOfKind<K>, doc: ModelDocument): string | undefined;
  fromModel(block: BlockOfKind<K>, doc: ModelDocument): unknown;
  /** Why the field cannot be edited here; null when it can. */
  readOnlyReason(block: BlockOfKind<K>, doc: ModelDocument): string | null;
  /** Builds the command for a new value; null for read-only fields or an unchanged value. */
  command(value: unknown, block: BlockOfKind<K>, doc: ModelDocument): BlockUpdateCommand<K> | null;
  render(
    block: BlockOfKind<K>,
    doc: ModelDocument,
    dispatch: (c: BlockUpdateCommand<K>) => void,
  ): ReactNode;
  display(block: BlockOfKind<K>, doc: ModelDocument): ReactNode;
}

/** A feature switched on and off from the section header (Downtime). */
export interface SectionToggleSpec<K extends BlockKind> {
  fromModel(block: BlockOfKind<K>): boolean;
  /** What the section says while off, so it reads like every other section when opened. */
  off(): string;
  toCommand(on: boolean, block: BlockOfKind<K>): BlockPatch<K>;
}

export type SectionSpec<K extends BlockKind> = {
  id: string;
  title: () => string;
  /**
   * "essential" sections open by default; "more" sections start collapsed unless they hold a
   * value other than the kind's default (density.md item 8).
   */
  disclosure: "essential" | "more";
  fields: readonly FormField<K>[];
} & (
  | { toggle: SectionToggleSpec<K>; summary?: never }
  | {
      toggle?: never;
      /** What a collapsed section holds ("2 pools"). A toggle's switch says it already. */
      summary?: (block: BlockOfKind<K>, doc: ModelDocument) => string;
    }
);

export function structurallyEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return (
    ka.length === kb.length &&
    ka.every((k) =>
      structurallyEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  );
}

const updateCommand = <K extends BlockKind>(
  block: BlockOfKind<K>,
  label: string,
  patch: BlockPatch<K>,
): BlockUpdateCommand<K> => ({
  command: "block.update",
  object: block.id,
  kind: block.kind as K,
  label: `${block.name}: ${label}`,
  patch,
});

/** The command a section toggle issues; null when it would not change anything. */
export function toggleCommand<K extends BlockKind>(
  section: SectionSpec<K>,
  on: boolean,
  block: BlockOfKind<K>,
): BlockUpdateCommand<K> | null {
  const toggle = section.toggle;
  if (!toggle || toggle.fromModel(block) === on) return null;
  return updateCommand(block, section.title(), toggle.toCommand(on, block));
}

/** Binds K so that V is inferred per field and checked against fromModel and toCommand. */
export function fieldsFor<K extends BlockKind>() {
  return <V,>(spec: FieldSpec<K, V>): FormField<K> => {
    // Writing back the value the model already holds is never a command: it would reset
    // lossy fields (a mode switch restores defaults) and add an empty undo step.
    const command = (
      value: V,
      block: BlockOfKind<K>,
      doc: ModelDocument,
    ): BlockUpdateCommand<K> | null =>
      spec.toCommand && !structurallyEqual(value, spec.fromModel(block, doc))
        ? updateCommand(block, spec.label(), spec.toCommand(value, block))
        : null;
    const control = spec.control as Control<V> & {
      style?: string;
      options?: { label(): string }[];
      range?: NumberRange;
    };
    return {
      id: spec.id,
      range: control.range ?? null,
      label: spec.label,
      assumption: spec.assumption,
      segments: control.style === "segmented" ? (control.options ?? []).map((o) => o.label()) : [],
      visible: (b) => spec.visible?.(b) ?? true,
      derived: (b, doc) => spec.derived?.(b, doc),
      hint: (b, doc) => spec.hint?.(b, doc),
      fromModel: spec.fromModel,
      readOnlyReason: (b, doc) => spec.readOnly?.(b, doc) ?? null,
      command: (value, block, doc) => command(value as V, block, doc),
      render: (block, doc, dispatch) =>
        spec.control.render({
          value: spec.fromModel(block, doc),
          onChange: (v) => {
            const c = command(v, block, doc);
            if (c) dispatch(c);
          },
          label: spec.label(),
          handle: `props:${block.kind}.${spec.id}`,
          doc,
        }),
      display: (block, doc) => spec.control.display(spec.fromModel(block, doc), doc),
    };
  };
}
