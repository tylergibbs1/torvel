import type { ReactNode } from "react";
import type { Distribution } from "../../data/distribution.ts";
import type {
  BlockKind,
  BlockOfKind,
  Duration,
  ModelDocument,
  ObjectId,
} from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import {
  blockLinks,
  type Control,
  capacity,
  choice,
  distribution,
  duration,
  number,
  resources,
  text,
  toggle,
} from "./controls.tsx";

/**
 * Properties forms, declared per block kind. Each field reads its value from the model
 * (fromModel) and turns an edit into a serializable command (toCommand). The panel renders
 * these specs; it holds no per-kind logic of its own.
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

export interface FieldSpec<K extends BlockKind, V> {
  id: string;
  label: () => string;
  hint?: (block: BlockOfKind<K>, doc: ModelDocument) => string;
  control: Control<V>;
  fromModel: (block: BlockOfKind<K>, doc: ModelDocument) => NoInfer<V>;
  /** Omit for read-only fields. */
  toCommand?: (value: NoInfer<V>, block: BlockOfKind<K>) => BlockPatch<K>;
  visible?: (block: BlockOfKind<K>) => boolean;
  /** Render full width under the section title instead of in the label column. */
  wide?: boolean;
}

/** A field with its value type erased, so fields of different types share one list. */
export interface FormField<K extends BlockKind> {
  id: string;
  label: () => string;
  wide: boolean;
  visible(block: BlockOfKind<K>): boolean;
  hint(block: BlockOfKind<K>, doc: ModelDocument): string | undefined;
  fromModel(block: BlockOfKind<K>, doc: ModelDocument): unknown;
  readOnly: boolean;
  /** Builds the command for a new value; null for read-only fields or an unchanged value. */
  command(value: unknown, block: BlockOfKind<K>, doc: ModelDocument): BlockUpdateCommand<K> | null;
  render(
    block: BlockOfKind<K>,
    doc: ModelDocument,
    dispatch: (c: BlockUpdateCommand<K>) => void,
  ): ReactNode;
}

export interface SectionSpec<K extends BlockKind> {
  id: string;
  title: () => string;
  /** Assumption key shown as a status chip on the section header. */
  assumption?: (block: BlockOfKind<K>) => string | null;
  defaultOpen?: boolean;
  fields: readonly FormField<K>[];
}

function structurallyEqual(a: unknown, b: unknown): boolean {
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

/** Binds K so that V is inferred per field and checked against fromModel and toCommand. */
function fieldsFor<K extends BlockKind>() {
  return <V,>(spec: FieldSpec<K, V>): FormField<K> => {
    // Writing back the value the model already holds is never a command: it would reset
    // lossy fields (a mode switch restores defaults) and add an empty undo step.
    const command = (
      value: V,
      block: BlockOfKind<K>,
      doc: ModelDocument,
    ): BlockUpdateCommand<K> | null =>
      spec.toCommand && !structurallyEqual(value, spec.fromModel(block, doc))
        ? {
            command: "block.update",
            object: block.id,
            kind: block.kind as K,
            label: `${block.name}: ${spec.label()}`,
            patch: spec.toCommand(value, block),
          }
        : null;
    return {
      id: spec.id,
      label: spec.label,
      wide: spec.wide ?? false,
      readOnly: !spec.toCommand,
      visible: (b) => spec.visible?.(b) ?? true,
      hint: (b, doc) => spec.hint?.(b, doc),
      fromModel: spec.fromModel,
      command: (value, block, doc) => command(value as V, block, doc),
      render: (block, doc, dispatch) =>
        spec.control.render({
          value: spec.fromModel(block, doc),
          onChange: spec.toCommand
            ? (v) => {
                const c = command(v, block, doc);
                if (c) dispatch(c);
              }
            : undefined,
          label: spec.label(),
          handle: `props:${block.kind}.${spec.id}`,
          doc,
        }),
    };
  };
}

const entities = () => t("field.entities");

const source = fieldsFor<"source">();
const processor = fieldsFor<"processor">();
const queue = fieldsFor<"queue">();
const delay = fieldsFor<"delay">();
const pool = fieldsFor<"resourcePool">();
const router = fieldsFor<"router">();
const batch = fieldsFor<"batch">();
const split = fieldsFor<"split">();
const transport = fieldsFor<"transportLink">();
const storage = fieldsFor<"storage">();
const sink = fieldsFor<"sink">();

const DEFAULT_INTERARRIVAL: Distribution = { kind: "exponential", mean: 60, unit: "s" };
const DEFAULT_MTBF: Duration = { value: 2, unit: "h" };
const DEFAULT_MTTR: Duration = { value: 10, unit: "min" };

const routeTarget = (b: BlockOfKind<"router">, doc: ModelDocument, port: "outT" | "outF") => {
  const c = doc.connections.find((x) => x.from === b.id && x.fromPort === port);
  return c ? (doc.blocks[c.to]?.name ?? t("kpi.empty")) : t("props.notConnected");
};

export type FormRegistry = { readonly [K in BlockKind]: readonly SectionSpec<K>[] };

export const FORMS: FormRegistry = {
  source: [
    {
      id: "arrivals",
      title: () => t("props.arrivals"),
      assumption: () => "arrivals",
      fields: [
        source({
          id: "arrivals.mode",
          label: () => t("props.definedBy"),
          control: choice(
            [
              { value: "interarrival", label: () => t("props.interarrivalTime") },
              { value: "rate", label: () => t("props.rate") },
            ],
            "segmented",
          ),
          fromModel: (b) => b.arrivals.mode,
          toCommand: (mode) => ({
            arrivals:
              mode === "rate" ? { mode, perHour: 60 } : { mode, time: DEFAULT_INTERARRIVAL },
          }),
        }),
        source({
          id: "arrivals.time",
          label: () => t("props.interarrival"),
          visible: (b) => b.arrivals.mode === "interarrival",
          control: distribution(),
          fromModel: (b) =>
            b.arrivals.mode === "interarrival" ? b.arrivals.time : DEFAULT_INTERARRIVAL,
          toCommand: (time) => ({ arrivals: { mode: "interarrival", time } }),
        }),
        source({
          id: "arrivals.rate",
          label: () => t("props.arrivalRate"),
          visible: (b) => b.arrivals.mode === "rate",
          control: number({ min: 0, step: 1, unit: () => t("props.perHour") }),
          fromModel: (b) => (b.arrivals.mode === "rate" ? b.arrivals.perHour : 60),
          toCommand: (perHour) => ({ arrivals: { mode: "rate", perHour } }),
        }),
        source({
          id: "limit",
          label: () => t("props.maxArrivals"),
          control: capacity(),
          fromModel: (b) => b.limit,
          toCommand: (limit) => ({ limit }),
        }),
      ],
    },
  ],
  processor: [
    {
      id: "duration",
      title: () => t("props.delayTime"),
      assumption: () => "duration",
      fields: [
        processor({
          id: "duration",
          label: () => t("props.delayTime"),
          wide: true,
          control: distribution(),
          fromModel: (b) => b.duration,
          toCommand: (duration) => ({ duration }),
        }),
      ],
    },
    {
      id: "capacity",
      title: () => t("props.capacity"),
      fields: [
        processor({
          id: "servers",
          label: () => t("props.servers"),
          control: number({ min: 1, integer: true, unit: () => t("props.parallel") }),
          fromModel: (b) => b.servers,
          toCommand: (servers) => ({ servers }),
        }),
        processor({
          id: "queueCapacity",
          label: () => t("props.queueCapacity"),
          hint: () => t("props.queueCapacityHint"),
          control: capacity(),
          fromModel: (b) => b.queueCapacity,
          toCommand: (queueCapacity) => ({ queueCapacity }),
        }),
      ],
    },
    {
      id: "resources",
      title: () => t("props.resources"),
      fields: [
        processor({
          id: "resources",
          label: () => t("props.resources"),
          wide: true,
          control: resources(),
          fromModel: (b) => b.resources,
          toCommand: (resources) => ({ resources }),
        }),
      ],
    },
    {
      id: "downtime",
      title: () => t("props.downtime"),
      assumption: (b) => (b.downtime ? "downtime" : null),
      fields: [
        processor({
          id: "downtime.enabled",
          label: () => t("props.failures"),
          control: toggle(),
          fromModel: (b) => b.downtime !== null,
          toCommand: (on) => ({ downtime: on ? { mtbf: DEFAULT_MTBF, mttr: DEFAULT_MTTR } : null }),
        }),
        processor({
          id: "downtime.mtbf",
          label: () => t("props.mtbf"),
          hint: () => t("props.mtbfHint"),
          visible: (b) => b.downtime !== null,
          control: duration(),
          fromModel: (b) => b.downtime?.mtbf ?? DEFAULT_MTBF,
          toCommand: (mtbf, b) => ({ downtime: { mttr: b.downtime?.mttr ?? DEFAULT_MTTR, mtbf } }),
        }),
        processor({
          id: "downtime.mttr",
          label: () => t("props.mttr"),
          visible: (b) => b.downtime !== null,
          control: duration(),
          fromModel: (b) => b.downtime?.mttr ?? DEFAULT_MTTR,
          toCommand: (mttr, b) => ({ downtime: { mtbf: b.downtime?.mtbf ?? DEFAULT_MTBF, mttr } }),
        }),
      ],
    },
  ],
  queue: [
    {
      id: "queue",
      title: () => t("props.queue"),
      assumption: () => "capacity",
      fields: [
        queue({
          id: "capacity",
          label: () => t("props.capacity"),
          control: capacity(),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
        queue({
          id: "discipline",
          label: () => t("props.queuing"),
          control: choice([
            { value: "fifo", label: () => t("props.fifo") },
            { value: "lifo", label: () => t("props.lifo") },
            { value: "priority", label: () => t("props.priority") },
          ]),
          fromModel: (b) => b.discipline,
          toCommand: (discipline) => ({ discipline }),
        }),
      ],
    },
  ],
  delay: [
    {
      id: "duration",
      title: () => t("props.delayTime"),
      assumption: () => "duration",
      fields: [
        delay({
          id: "duration",
          label: () => t("props.delayTime"),
          wide: true,
          control: distribution(),
          fromModel: (b) => b.duration,
          toCommand: (duration) => ({ duration }),
        }),
      ],
    },
    {
      id: "capacity",
      title: () => t("props.capacity"),
      fields: [
        delay({
          id: "capacity",
          label: () => t("props.capacity"),
          control: capacity(),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
      ],
    },
  ],
  resourcePool: [
    {
      id: "set",
      title: () => t("props.resourceSet"),
      assumption: () => "capacity",
      fields: [
        pool({
          id: "capacity",
          label: () => t("props.capacity"),
          control: number({ min: 0, integer: true, unit: () => t("props.units") }),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
        pool({
          id: "seizedBy",
          label: () => t("props.seizedBy"),
          control: blockLinks(() => t("props.noUsers")),
          fromModel: (b, doc) =>
            doc.order
              .map((id) => doc.blocks[id])
              .filter(
                (x): x is BlockOfKind<"processor"> =>
                  x?.kind === "processor" && x.resources.some((r) => r.pool === b.id),
              ),
        }),
      ],
    },
  ],
  router: [
    {
      id: "select",
      title: () => t("props.selectOutput"),
      assumption: () => "probabilityTrue",
      fields: [
        router({
          id: "condition",
          label: () => t("props.condition"),
          control: text(),
          fromModel: () => t("props.byProbability"),
        }),
        router({
          id: "probabilityTrue",
          label: () => t("props.probability"),
          hint: (b, doc) =>
            t("props.routeHint", {
              t: routeTarget(b, doc, "outT"),
              f: routeTarget(b, doc, "outF"),
            }),
          control: number({ min: 0, max: 1, step: 0.01, unit: () => t("props.true") }),
          fromModel: (b) => b.probabilityTrue,
          toCommand: (probabilityTrue) => ({ probabilityTrue }),
        }),
      ],
    },
  ],
  batch: [
    {
      id: "batch",
      title: () => t("props.batchSize"),
      fields: [
        batch({
          id: "size",
          label: () => t("props.batchSize"),
          control: number({ min: 1, integer: true, unit: entities }),
          fromModel: (b) => b.size,
          toCommand: (size) => ({ size }),
        }),
      ],
    },
  ],
  split: [
    {
      id: "split",
      title: () => t("props.copies"),
      fields: [
        split({
          id: "copies",
          label: () => t("props.copies"),
          control: number({ min: 1, integer: true, unit: entities }),
          fromModel: (b) => b.copies,
          toCommand: (copies) => ({ copies }),
        }),
      ],
    },
  ],
  transportLink: [
    {
      id: "movement",
      title: () => t("props.movement"),
      fields: [
        transport({
          id: "speed",
          label: () => t("props.speed"),
          control: number({ min: 0.01, step: 0.1, unit: () => t("props.mps") }),
          fromModel: (b) => b.speed,
          toCommand: (speed) => ({ speed }),
        }),
        transport({
          id: "capacity",
          label: () => t("props.capacity"),
          control: capacity(),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
      ],
    },
  ],
  storage: [
    {
      id: "slots",
      title: () => t("props.slots"),
      fields: [
        storage({
          id: "capacity",
          label: () => t("props.capacity"),
          control: capacity(() => t("props.slotsUnit")),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
      ],
    },
  ],
  sink: [
    {
      id: "disposal",
      title: () => t("props.disposal"),
      fields: [
        sink({
          id: "note",
          label: () => t("props.disposal"),
          wide: true,
          control: text(),
          fromModel: () => t("props.disposalNote"),
        }),
      ],
    },
  ],
};

/** The form for a block, typed to its kind. */
export function formFor<K extends BlockKind>(block: BlockOfKind<K>): readonly SectionSpec<K>[] {
  return FORMS[block.kind as K];
}

/** Applies a command's patch to a block. Pure; the model store wraps it with undo. */
export function applyPatch<K extends BlockKind>(
  block: BlockOfKind<K>,
  patch: BlockPatch<K>,
): BlockOfKind<K> {
  return { ...block, ...patch };
}
