import {
  Batch,
  Battery,
  ConveyorGap,
  Fleet,
  GateTakt,
  METRES_PER_SECOND_PER_SPEED_UNIT,
  Processor,
  ResourcePool,
  Split,
  vehicleKinematics,
} from "@torvel/contracts";
import type { ReactNode } from "react";
import type { Distribution } from "../../data/distribution.ts";
import type {
  BlockKind,
  BlockOfKind,
  Divert,
  Duration,
  Maintenance,
  Merge,
  ModelDocument,
  ObjectId,
  PoolMovement,
  QueueTimeout,
} from "../../data/types.ts";
import { type PlainMessageId, t } from "../../locales/t.ts";
import { defaultBlock } from "../../state/document-ops.ts";
import {
  assignments,
  expressionText,
  measureStarts,
  numberAttribute,
  routeCondition,
} from "./attribute-controls.tsx";
import {
  billOfMaterials,
  blockChoice,
  blockLinks,
  bounded,
  type Control,
  changeovers,
  choice,
  contractRange,
  distribution,
  duration,
  entityTypeChoice,
  type FieldUnit,
  floorPath,
  kindChoice,
  matchKey,
  type NumberRange,
  number,
  poolList,
  resources,
  scheduleChoice,
  timing,
} from "./controls.tsx";
import { divertRule, mergeRule, stationList } from "./conveyor-controls.tsx";
import { live } from "./live-controls.tsx";
import { STORAGE_FORMS } from "./storage-forms.tsx";

const PREEMPTION = [
  { value: "none", label: () => t("props.preemptNone") },
  { value: "wait", label: () => t("props.preemptWait") },
  { value: "seizeAnyOther", label: () => t("props.preemptAnyOther") },
  { value: "terminate", label: () => t("props.preemptTerminate") },
] as const;

/**
 * Ranges for fields the model stores in another shape, so the contract has no number to read:
 * a rate becomes an exponential interarrival mean (above 0), a probability two branch weights,
 * a speed a positive Speed.
 */
const ARRIVAL_RATE: NumberRange = { integer: false, min: 0.01, max: null };
const PROBABILITY: NumberRange = { integer: false, min: 0, max: 1 };
const SPEED: NumberRange = { integer: false, min: 0.01, max: null };
const METRES: NumberRange = { integer: false, min: 0.01, max: null };
const GAP = contractRange(ConveyorGap.shape.value);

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
const conveyor = fieldsFor<"conveyor">();
const transfer = fieldsFor<"transfer">();
const tableSource = fieldsFor<"tableSource">();
const sink = fieldsFor<"sink">();
const seize = fieldsFor<"seize">();
const release = fieldsFor<"release">();
const gate = fieldsFor<"gate">();
const match = fieldsFor<"match">();
const assemble = fieldsFor<"assemble">();
const unbatch = fieldsFor<"unbatch">();
const assign = fieldsFor<"assign">();
const measureStart = fieldsFor<"measureStart">();
const measureEnd = fieldsFor<"measureEnd">();

/** The objects connected into and out of `id`, in connection order. */
const inputsOf = (doc: ModelDocument, id: string) =>
  doc.connections.filter((c) => c.to === id).map((c) => c.from);
const outputsOf = (doc: ModelDocument, id: string) =>
  doc.connections.filter((c) => c.from === id).map((c) => c.to);

/** What a conveyor and a transfer share: how waiting inputs merge and items divert. */
interface Junction {
  readonly id: ObjectId;
  readonly merge: Merge;
  readonly divert: Divert | null;
}

/**
 * The merge and divert section of a conveyor or a transfer. `of` and `patch` are identities at
 * each call (where the kind is known), so the shared fields stay typed without casts.
 */
function junctionSection<K extends BlockKind>(
  field: ReturnType<typeof fieldsFor<K>>,
  of: (b: BlockOfKind<K>) => Junction,
  patch: (p: Pick<Junction, "merge"> | Pick<Junction, "divert">) => BlockPatch<K>,
): SectionSpec<K> {
  return {
    id: "junction",
    disclosure: "more",
    title: () => t("props.junction"),
    summary: (b) => {
      const j = of(b);
      return j.divert === null ? t(MERGE_LABEL[j.merge.kind]) : t(DIVERT_LABEL[j.divert.kind]);
    },
    fields: [
      field({
        id: "merge",
        label: () => t("props.merge"),
        control: mergeRule(),
        hint: (b, doc) =>
          inputsOf(doc, of(b).id).length < 2 ? t("props.mergeOneInput") : t("props.mergeHint"),
        fromModel: (b, doc) => ({ merge: of(b).merge, inputs: inputsOf(doc, of(b).id) }),
        toCommand: (v) => patch({ merge: v.merge }),
      }),
      field({
        id: "divert",
        label: () => t("props.divert"),
        control: divertRule(),
        hint: (b, doc) =>
          outputsOf(doc, of(b).id).length < 2 ? t("props.divertOneOutput") : t("props.divertHint"),
        fromModel: (b, doc) => ({ divert: of(b).divert, outputs: outputsOf(doc, of(b).id) }),
        toCommand: (v) => patch({ divert: v.divert }),
      }),
    ],
  };
}

const MERGE_LABEL = {
  firstCome: "props.mergeFirstCome",
  priority: "props.mergePriority",
} as const satisfies Record<Merge["kind"], PlainMessageId>;
const DIVERT_LABEL = {
  roundRobin: "props.divert.roundRobin",
  condition: "props.divert.condition",
  destination: "props.divert.destination",
} as const satisfies Record<Divert["kind"], PlainMessageId>;

const ROUTE_MODES = [
  { value: "chance", label: () => t("props.routeChance") },
  { value: "condition", label: () => t("props.routeCondition") },
] as const;

const NEW_CONDITION = "";

/** Walking at 1 m/s from the pool's own place, back home after each job. */
const NEW_MOVEMENT: Omit<PoolMovement, "home"> = { speed: 1, return: "home" };
const walkOf = (b: BlockOfKind<"resourcePool">): PoolMovement =>
  b.movement ?? { ...NEW_MOVEMENT, home: b.id };

const GATE_MODES = [
  { value: "takt", label: () => t("props.gateTakt") },
  { value: "schedule", label: () => t("props.gateSchedule") },
] as const;
const DEFAULT_TAKT: Duration = { value: 1, unit: "min" };

const DEFAULT_INTERARRIVAL: Distribution = { kind: "exponential", mean: 60, unit: "s" };
const DEFAULT_MTBF: Duration = { value: 2, unit: "h" };
const DEFAULT_MTTR: Duration = { value: 10, unit: "min" };
const DEFAULT_MAINTENANCE: Maintenance = {
  every: { value: 8, unit: "h" },
  duration: { value: 30, unit: "min" },
};
const DEFAULT_TIMEOUT: QueueTimeout = {
  after: { kind: "constant", value: 10, unit: "min" },
  action: "leave",
};

const routeTarget = (b: BlockOfKind<"router">, doc: ModelDocument, port: "outT" | "outF") => {
  const c = doc.connections.find((x) => x.from === b.id && x.fromPort === port);
  return c ? (doc.blocks[c.to]?.name ?? t("props.notConnected")) : t("props.notConnected");
};

const percent = (p: number) => Math.round(p * 1000) / 10;

const fleet = fieldsFor<"fleet">();
const carry = fieldsFor<"fleetTransport">();

const PRESETS = [
  { value: "forklift", label: () => t("form.fleet.presetForklift") },
  { value: "agv", label: () => t("form.fleet.presetAgv") },
  { value: "amr", label: () => t("form.fleet.presetAmr") },
  { value: "custom", label: () => t("form.fleet.custom") },
] as const;
type VehicleChoice = (typeof PRESETS)[number]["value"];

/** A vehicle's numbers in m/s and m/s²: a preset's, or its own. */
const motionOf = (b: BlockOfKind<"fleet">) => {
  const k = vehicleKinematics(b.vehicle);
  return {
    speed: k.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[k.speed.unit],
    acceleration: k.acceleration.value,
    deceleration: k.deceleration.value,
  };
};
const customVehicle = (m: ReturnType<typeof motionOf>): BlockOfKind<"fleet">["vehicle"] => ({
  kind: "custom",
  speed: { value: m.speed, unit: "m/s" },
  acceleration: { value: m.acceleration, unit: "m/s2" },
  deceleration: { value: m.deceleration, unit: "m/s2" },
});
const ACCELERATION: NumberRange = { integer: false, min: 0.01, max: 20 };

type Dispatch = BlockOfKind<"fleet">["dispatch"];
const DISPATCH = [
  { value: "nearestIdle", label: () => t("form.fleet.dispatchNearest") },
  { value: "fifo", label: () => t("form.fleet.dispatchFifo") },
  { value: "priority", label: () => t("form.fleet.dispatchPriority") },
  { value: "expression", label: () => t("form.fleet.dispatchExpression") },
  { value: "external", label: () => t("form.fleet.dispatchExternal") },
] as const satisfies readonly { value: Dispatch["kind"]; label: () => string }[];
const DISPATCH_HINT: Readonly<Record<Dispatch["kind"], () => string>> = {
  nearestIdle: () => t("form.fleet.dispatchHint"),
  fifo: () => t("form.fleet.dispatchHint"),
  priority: () => t("form.fleet.dispatchPriorityHint"),
  expression: () => t("form.fleet.dispatchExpressionHint"),
  external: () => t("form.fleet.dispatchExternalHint"),
};
/** The attribute a new priority or expression rule reads; the panel then offers the model's. */
const PRIORITY_ATTRIBUTE = "priority";
const newDispatch = (kind: Dispatch["kind"]): Dispatch => {
  switch (kind) {
    case "priority":
      return { kind, priority: { attribute: PRIORITY_ATTRIBUTE, order: "highestFirst" } };
    case "expression":
      return { kind, expr: PRIORITY_ATTRIBUTE };
    default:
      return { kind };
  }
};
const priorityOf = (b: BlockOfKind<"fleet">) =>
  b.dispatch.kind === "priority"
    ? b.dispatch.priority
    : { attribute: PRIORITY_ATTRIBUTE, order: "highestFirst" as const };

/** 5 % a km, charging 50 % an hour, linear to 80 % then tapering; one charger. */
const NEW_BATTERY: Battery = {
  usePerKm: 5,
  chargeRate: 50,
  taperFrom: 80,
  rechargeBelow: 20,
  chargeTo: 90,
  chargers: 1,
  initial: 100,
};
const batteryOf = (b: BlockOfKind<"fleet">): Battery => b.battery ?? NEW_BATTERY;
const PERCENT: NumberRange = contractRange(Battery.shape.chargeTo);
const batteryField = (
  key: "usePerKm" | "chargeRate" | "rechargeBelow" | "chargeTo",
  label: () => string,
  range: NumberRange,
  unit: FieldUnit,
) =>
  fleet({
    id: `battery.${key}`,
    label,
    visible: (b) => b.battery !== null,
    control: number(range, { unit }),
    fromModel: (b) => batteryOf(b)[key],
    toCommand: (value, b) => ({ battery: { ...batteryOf(b), [key]: value } }),
  });

const FLEET_FORM: readonly SectionSpec<"fleet">[] = [
  {
    id: "vehicles",
    disclosure: "essential",
    title: () => t("form.fleet.vehicles"),
    fields: [
      fleet({
        id: "vehicles",
        label: () => t("form.fleet.count"),
        assumption: "vehicles",
        control: number(contractRange(Fleet.shape.vehicles), { unit: "unit.vehicles" }),
        fromModel: (b) => b.vehicles,
        toCommand: (vehicles) => ({ vehicles }),
      }),
      fleet({
        id: "loads",
        label: () => t("form.fleet.loads"),
        hint: () => t("form.fleet.loadsHint"),
        control: number(contractRange(Fleet.shape.loads), { unit: "unit.entities" }),
        fromModel: (b) => b.loads,
        toCommand: (loads) => ({ loads }),
      }),
      fleet({
        id: "vehicle",
        label: () => t("form.fleet.vehicle"),
        control: choice<VehicleChoice>(PRESETS),
        fromModel: (b) => (b.vehicle.kind === "preset" ? b.vehicle.preset : "custom"),
        // Custom starts from the numbers the vehicle has now, so the switch changes nothing yet.
        toCommand: (v, b) => ({
          vehicle: v === "custom" ? customVehicle(motionOf(b)) : { kind: "preset", preset: v },
        }),
      }),
      ...(["speed", "acceleration", "deceleration"] as const).map((key) =>
        fleet({
          id: `vehicle.${key}`,
          label: () => t(`form.fleet.${key}`),
          visible: (b) => b.vehicle.kind === "custom",
          control:
            key === "speed"
              ? number(SPEED, { step: 0.1, unit: "unit.mps" })
              : number(ACCELERATION, { step: 0.1, unit: "unit.mps2" }),
          fromModel: (b) => motionOf(b)[key],
          toCommand: (value, b) => ({ vehicle: customVehicle({ ...motionOf(b), [key]: value }) }),
        }),
      ),
    ],
  },
  {
    id: "dispatch",
    disclosure: "essential",
    title: () => t("form.fleet.dispatch"),
    fields: [
      fleet({
        id: "dispatch",
        label: () => t("form.fleet.rule"),
        hint: (b) => DISPATCH_HINT[b.dispatch.kind](),
        control: choice(DISPATCH),
        fromModel: (b) => b.dispatch.kind,
        toCommand: (kind) => ({ dispatch: newDispatch(kind) }),
      }),
      fleet({
        id: "dispatch.attribute",
        label: () => t("form.fleet.dispatchAttribute"),
        visible: (b) => b.dispatch.kind === "priority",
        control: numberAttribute(),
        fromModel: (b) => priorityOf(b).attribute,
        toCommand: (attribute, b) => ({
          dispatch: { kind: "priority", priority: { ...priorityOf(b), attribute } },
        }),
      }),
      fleet({
        id: "dispatch.order",
        label: () => t("form.fleet.dispatchOrder"),
        visible: (b) => b.dispatch.kind === "priority",
        control: choice([
          { value: "highestFirst", label: () => t("form.fleet.highestFirst") },
          { value: "lowestFirst", label: () => t("form.fleet.lowestFirst") },
        ]),
        fromModel: (b) => priorityOf(b).order,
        toCommand: (order, b) => ({
          dispatch: { kind: "priority", priority: { ...priorityOf(b), order } },
        }),
      }),
      fleet({
        id: "dispatch.expr",
        label: () => t("form.fleet.dispatchExpr"),
        visible: (b) => b.dispatch.kind === "expression",
        control: expressionText(),
        fromModel: (b) => (b.dispatch.kind === "expression" ? b.dispatch.expr : ""),
        toCommand: (expr) => ({ dispatch: { kind: "expression", expr } }),
      }),
    ],
  },
  {
    id: "driving",
    disclosure: "more",
    title: () => t("form.fleet.driving"),
    fields: [
      fleet({
        id: "guidance",
        label: () => t("form.fleet.guidance"),
        control: choice(
          [
            { value: "free", label: () => t("form.fleet.free") },
            { value: "network", label: () => t("form.fleet.network") },
          ],
          "segmented",
        ),
        fromModel: (b) => b.guidance.kind,
        toCommand: (kind) => ({
          guidance: kind === "network" ? { kind, zoneControl: false } : { kind },
        }),
      }),
      fleet({
        id: "zoneControl",
        label: () => t("form.fleet.zoneControl"),
        hint: () => t("form.fleet.zoneControlHint"),
        visible: (b) => b.guidance.kind === "network",
        control: choice(
          [
            { value: "off", label: () => t("form.fleet.zoneOff") },
            { value: "on", label: () => t("form.fleet.zoneOn") },
          ],
          "segmented",
        ),
        fromModel: (b) => (b.guidance.kind === "network" && b.guidance.zoneControl ? "on" : "off"),
        toCommand: (z) => ({ guidance: { kind: "network", zoneControl: z === "on" } }),
      }),
      fleet({
        id: "parking",
        label: () => t("form.fleet.parking"),
        control: choice(
          [
            { value: "home", label: () => t("form.fleet.parkHome") },
            { value: "stay", label: () => t("form.fleet.parkStay") },
          ],
          "segmented",
        ),
        fromModel: (b) => b.parking,
        toCommand: (parking) => ({ parking }),
      }),
    ],
  },
  {
    id: "battery",
    disclosure: "more",
    title: () => t("form.fleet.battery"),
    toggle: {
      fromModel: (b) => b.battery !== null,
      off: () => t("form.fleet.batteryOff"),
      toCommand: (on) => ({ battery: on ? NEW_BATTERY : null }),
    },
    fields: [
      batteryField(
        "usePerKm",
        () => t("form.fleet.use"),
        { integer: false, min: 0.01, max: 100 },
        "unit.percentPerKm",
      ),
      batteryField(
        "chargeRate",
        () => t("form.fleet.chargeRate"),
        { integer: false, min: 0.01, max: 10_000 },
        "unit.percentPerHour",
      ),
      batteryField("rechargeBelow", () => t("form.fleet.rechargeBelow"), PERCENT, "unit.percent"),
      batteryField("chargeTo", () => t("form.fleet.chargeTo"), PERCENT, "unit.percent"),
      fleet({
        id: "battery.chargers",
        label: () => t("form.fleet.chargers"),
        hint: () => t("form.fleet.chargersHint"),
        visible: (b) => b.battery !== null,
        control: number(contractRange(Battery.shape.chargers)),
        fromModel: (b) => batteryOf(b).chargers,
        toCommand: (chargers, b) => ({ battery: { ...batteryOf(b), chargers } }),
      }),
    ],
  },
];

const DEFAULT_HANDLING: Distribution = { kind: "constant", value: 30, unit: "s" };

const FLEET_TRANSPORT_FORM: readonly SectionSpec<"fleetTransport">[] = [
  {
    id: "carry",
    disclosure: "essential",
    title: () => t("form.fleetTransport.carrying"),
    fields: [
      carry({
        id: "fleet",
        label: () => t("form.fleetTransport.fleet"),
        hint: (_b, doc) =>
          doc.order.some((id) => doc.blocks[id]?.kind === "fleet")
            ? undefined
            : t("form.fleetTransport.noFleet"),
        control: kindChoice("fleet", () => t("form.fleetTransport.fleetNone")),
        fromModel: (b) => b.fleet,
        toCommand: (fleet) => ({ fleet }),
      }),
      carry({
        id: "capacity",
        label: () => t("props.waitingRoom"),
        control: bounded({ unit: "unit.entities" }),
        fromModel: (b) => b.capacity,
        toCommand: (capacity) => ({ capacity }),
      }),
    ],
  },
  {
    id: "handling",
    disclosure: "more",
    title: () => t("form.fleetTransport.handling"),
    toggle: {
      fromModel: (b) => b.loadTime !== null || b.unloadTime !== null,
      off: () => t("form.fleetTransport.handlingOff"),
      toCommand: (on) =>
        on
          ? { loadTime: DEFAULT_HANDLING, unloadTime: DEFAULT_HANDLING }
          : { loadTime: null, unloadTime: null },
    },
    fields: (["loadTime", "unloadTime"] as const).map((key) =>
      carry({
        id: key,
        label: () => t(`form.fleetTransport.${key}`),
        assumption: key,
        visible: (b) => b.loadTime !== null || b.unloadTime !== null,
        control: distribution(),
        fromModel: (b) => b[key] ?? DEFAULT_HANDLING,
        toCommand: (d) => ({ [key]: d }),
      }),
    ),
  },
];

export type FormRegistry = { readonly [K in BlockKind]: readonly SectionSpec<K>[] };

export const FORMS: FormRegistry = {
  ...STORAGE_FORMS,
  source: [
    {
      id: "arrivals",
      disclosure: "essential",
      title: () => t("props.arrivals"),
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
          label: () => t("props.time"),
          visible: (b) => b.arrivals.mode === "interarrival",
          assumption: "arrivals",
          control: distribution(),
          fromModel: (b) =>
            b.arrivals.mode === "interarrival" ? b.arrivals.time : DEFAULT_INTERARRIVAL,
          toCommand: (time) => ({ arrivals: { mode: "interarrival", time } }),
        }),
        source({
          id: "arrivals.rate",
          label: () => t("props.arrivalRate"),
          visible: (b) => b.arrivals.mode === "rate",
          assumption: "arrivals",
          control: number(ARRIVAL_RATE, { step: 1, unit: "unit.perHour" }),
          fromModel: (b) => (b.arrivals.mode === "rate" ? b.arrivals.perHour : 60),
          toCommand: (perHour) => ({ arrivals: { mode: "rate", perHour } }),
        }),
        source({
          id: "limit",
          label: () => t("props.maxArrivals"),
          control: bounded({ unit: "unit.entities" }),
          fromModel: (b) => b.limit,
          toCommand: (limit) => ({ limit }),
        }),
      ],
    },
  ],
  processor: [
    {
      id: "duration",
      disclosure: "essential",
      title: () => t("props.delayTime"),
      fields: [
        processor({
          id: "duration",
          label: () => t("props.delayTime"),
          assumption: "duration",
          control: timing(),
          fromModel: (b) => b.duration,
          toCommand: (duration) => ({ duration }),
        }),
      ],
    },
    {
      id: "capacity",
      disclosure: "essential",
      title: () => t("props.capacity"),
      fields: [
        processor({
          id: "servers",
          label: () => t("props.servers"),
          assumption: "servers",
          control: number(contractRange(Processor.shape.capacity)),
          fromModel: (b) => b.servers,
          toCommand: (servers) => ({ servers }),
        }),
        processor({
          id: "queueCapacity",
          label: () => t("props.queueCapacity"),
          // 0 is the one value whose meaning is not obvious from the number.
          hint: (b) =>
            b.queueCapacity.kind === "finite" && b.queueCapacity.value === 0
              ? t("props.noWaitingRoom")
              : undefined,
          control: bounded({ unit: "unit.entities", min: 0 }),
          fromModel: (b) => b.queueCapacity,
          toCommand: (queueCapacity) => ({ queueCapacity }),
        }),
      ],
    },
    {
      id: "resources",
      disclosure: "more",
      title: () => t("props.resources"),
      summary: (b) =>
        b.resources.length === 0
          ? t("props.none")
          : t("props.poolCount", { count: b.resources.length }),
      fields: [
        processor({
          id: "resources",
          label: () => t("props.resources"),
          hint: (b, doc) =>
            !doc.order.some((id) => doc.blocks[id]?.kind === "resourcePool")
              ? t("props.addResourceNone")
              : b.resources.length === 0
                ? t("props.noResources")
                : undefined,
          control: resources(),
          fromModel: (b) => b.resources,
          toCommand: (resources) => ({ resources }),
        }),
      ],
    },
    {
      id: "downtime",
      disclosure: "more",
      title: () => t("props.downtime"),
      toggle: {
        fromModel: (b) => b.downtime !== null,
        off: () => t("props.downtimeOff"),
        toCommand: (on) => ({ downtime: on ? { mtbf: DEFAULT_MTBF, mttr: DEFAULT_MTTR } : null }),
      },
      fields: [
        processor({
          id: "downtime.mtbf",
          label: () => t("props.mtbf"),
          hint: () => t("props.mtbfHint"),
          assumption: "downtime",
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
    {
      id: "maintenance",
      disclosure: "more",
      title: () => t("props.maintenance"),
      toggle: {
        fromModel: (b) => b.maintenance !== null,
        off: () => t("props.maintenanceOff"),
        toCommand: (on) => ({ maintenance: on ? DEFAULT_MAINTENANCE : null }),
      },
      fields: [
        processor({
          id: "maintenance.every",
          label: () => t("props.maintenanceEvery"),
          hint: () => t("props.maintenanceEveryHint"),
          visible: (b) => b.maintenance !== null,
          control: duration(),
          fromModel: (b) => b.maintenance?.every ?? DEFAULT_MAINTENANCE.every,
          toCommand: (every, b) => ({
            maintenance: { duration: (b.maintenance ?? DEFAULT_MAINTENANCE).duration, every },
          }),
        }),
        processor({
          id: "maintenance.duration",
          label: () => t("props.maintenanceDuration"),
          visible: (b) => b.maintenance !== null,
          control: duration(),
          fromModel: (b) => b.maintenance?.duration ?? DEFAULT_MAINTENANCE.duration,
          toCommand: (duration, b) => ({
            maintenance: { every: (b.maintenance ?? DEFAULT_MAINTENANCE).every, duration },
          }),
        }),
      ],
    },
    {
      id: "setup",
      disclosure: "more",
      title: () => t("props.setup"),
      toggle: {
        fromModel: (b) => b.setup !== null,
        off: () => t("props.setupOff"),
        toCommand: (on) => ({ setup: on ? { changeovers: [], otherwise: null } : null }),
      },
      fields: [
        processor({
          id: "setup.changeovers",
          label: () => t("props.changeovers"),
          hint: () => t("props.changeoversHint"),
          visible: (b) => b.setup !== null,
          control: changeovers(),
          fromModel: (b) => b.setup ?? { changeovers: [], otherwise: null },
          toCommand: (setup) => ({ setup }),
        }),
      ],
    },
    {
      id: "calendar",
      disclosure: "more",
      title: () => t("props.calendar"),
      fields: [
        processor({
          id: "schedule",
          label: () => t("props.schedule"),
          hint: () => t("props.scheduleHint"),
          control: scheduleChoice(() => t("props.alwaysOn")),
          fromModel: (b) => b.schedule,
          toCommand: (schedule) => ({ schedule }),
        }),
      ],
    },
  ],
  queue: [
    {
      id: "queue",
      disclosure: "essential",
      title: () => t("props.queuing"),
      fields: [
        queue({
          id: "capacity",
          label: () => t("props.capacity"),
          assumption: "capacity",
          control: bounded({ unit: "unit.entities" }),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
        queue({
          id: "discipline",
          label: () => t("props.order"),
          control: choice([
            { value: "fifo", label: () => t("props.fifo") },
            { value: "lifo", label: () => t("props.lifo") },
            { value: "priority", label: () => t("props.priority") },
          ]),
          fromModel: (b) => b.discipline,
          toCommand: (discipline) => ({ discipline }),
        }),
        queue({
          id: "whenFull",
          label: () => t("props.whenFull"),
          control: choice([
            { value: "block", label: () => t("props.whenFullBlock") },
            { value: "drop", label: () => t("props.whenFullDrop") },
          ]),
          fromModel: (b) => b.whenFull,
          toCommand: (whenFull) => ({ whenFull }),
        }),
      ],
    },
    {
      id: "timeout",
      disclosure: "more",
      title: () => t("props.timeout"),
      toggle: {
        fromModel: (b) => b.timeout !== null,
        off: () => t("props.timeoutOff"),
        toCommand: (on) => ({ timeout: on ? DEFAULT_TIMEOUT : null }),
      },
      fields: [
        queue({
          id: "timeout.after",
          label: () => t("props.timeoutAfter"),
          hint: () => t("props.timeoutAfterHint"),
          visible: (b) => b.timeout !== null,
          control: distribution(),
          fromModel: (b) => (b.timeout ?? DEFAULT_TIMEOUT).after,
          toCommand: (after, b) => ({ timeout: { ...(b.timeout ?? DEFAULT_TIMEOUT), after } }),
        }),
        queue({
          id: "timeout.action",
          label: () => t("props.timeoutThen"),
          visible: (b) => b.timeout !== null,
          control: choice([
            { value: "leave", label: () => t("props.timeoutLeave") },
            { value: "divert", label: () => t("props.timeoutDivert") },
          ]),
          fromModel: (b) => (b.timeout ?? DEFAULT_TIMEOUT).action,
          toCommand: (action, b) => ({ timeout: { ...(b.timeout ?? DEFAULT_TIMEOUT), action } }),
        }),
      ],
    },
  ],
  delay: [
    {
      id: "duration",
      disclosure: "essential",
      title: () => t("props.delayTime"),
      fields: [
        delay({
          id: "duration",
          label: () => t("props.delayTime"),
          assumption: "duration",
          control: timing(),
          fromModel: (b) => b.duration,
          toCommand: (duration) => ({ duration }),
        }),
      ],
    },
    {
      id: "capacity",
      disclosure: "more",
      title: () => t("props.capacity"),
      summary: (b) =>
        b.capacity.kind === "unbounded" ? t("bounded.unlimited") : String(b.capacity.value),
      fields: [
        delay({
          id: "capacity",
          label: () => t("props.capacity"),
          control: bounded({ unit: "unit.entities" }),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
      ],
    },
  ],
  resourcePool: [
    {
      id: "set",
      disclosure: "essential",
      title: () => t("props.resourceSet"),
      fields: [
        pool({
          id: "capacity",
          label: () => t("props.capacity"),
          assumption: "capacity",
          control: number(contractRange(ResourcePool.shape.capacity)),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
        pool({
          id: "seizedBy",
          label: () => t("props.seizedBy"),
          control: blockLinks(() => t("props.noUsers")),
          readOnly: () => t("props.seizedByReason"),
          fromModel: (b, doc) =>
            doc.order
              .map((id) => doc.blocks[id])
              .filter(
                (x): x is BlockOfKind<"processor" | "seize"> =>
                  (x?.kind === "processor" || x?.kind === "seize") &&
                  x.resources.some((r) => r.pool === b.id),
              ),
        }),
      ],
    },
    {
      id: "calendar",
      disclosure: "more",
      title: () => t("props.calendar"),
      fields: [
        pool({
          id: "schedule",
          label: () => t("props.schedule"),
          hint: () => t("props.scheduleHint"),
          control: scheduleChoice(() => t("props.alwaysOn")),
          fromModel: (b) => b.schedule,
          toCommand: (schedule) => ({ schedule }),
        }),
      ],
    },
    {
      id: "walking",
      disclosure: "more",
      title: () => t("props.walking"),
      toggle: {
        fromModel: (b) => b.movement !== null,
        off: () => t("props.walkingOff"),
        toCommand: (on, b) => ({ movement: on ? { ...NEW_MOVEMENT, home: b.id } : null }),
      },
      fields: [
        pool({
          id: "movement.home",
          label: () => t("props.walkHome"),
          hint: () => t("props.walkHomeHint"),
          visible: (b) => b.movement !== null,
          control: blockChoice(),
          fromModel: (b) => b.movement?.home ?? b.id,
          toCommand: (home, b) => ({ movement: { ...walkOf(b), home } }),
        }),
        pool({
          id: "movement.speed",
          label: () => t("props.walkSpeed"),
          visible: (b) => b.movement !== null,
          control: number(SPEED, { step: 0.1, unit: "unit.mps" }),
          fromModel: (b) => walkOf(b).speed,
          toCommand: (speed, b) => ({ movement: { ...walkOf(b), speed } }),
        }),
        pool({
          id: "movement.return",
          label: () => t("props.walkAfter"),
          visible: (b) => b.movement !== null,
          control: choice(
            [
              { value: "home", label: () => t("props.walkBack") },
              { value: "stay", label: () => t("props.walkStay") },
            ],
            "segmented",
          ),
          fromModel: (b) => walkOf(b).return,
          toCommand: (ret, b) => ({ movement: { ...walkOf(b), return: ret } }),
        }),
      ],
    },
  ],
  router: [
    {
      id: "select",
      disclosure: "essential",
      title: () => t("props.routing"),
      fields: [
        router({
          id: "mode",
          label: () => t("props.routeBy"),
          control: choice(ROUTE_MODES, "segmented"),
          fromModel: (b) => (b.condition === null ? "chance" : "condition"),
          toCommand: (mode) => ({
            condition: mode === "chance" ? null : NEW_CONDITION,
          }),
        }),
        router({
          id: "condition",
          label: () => t("props.routeIf"),
          visible: (b) => b.condition !== null,
          control: routeCondition(),
          fromModel: (b) => b.condition ?? NEW_CONDITION,
          toCommand: (condition) => ({ condition }),
        }),
        router({
          id: "probabilityTrue",
          visible: (b) => b.condition === null,
          label: () => t("props.probability"),
          assumption: "probabilityTrue",
          derived: (b, doc) =>
            t("props.routeShare", {
              p: percent(b.probabilityTrue),
              t: routeTarget(b, doc, "outT"),
              q: percent(1 - b.probabilityTrue),
              f: routeTarget(b, doc, "outF"),
            }),
          control: number(PROBABILITY, { step: 0.01 }),
          fromModel: (b) => b.probabilityTrue,
          toCommand: (probabilityTrue) => ({ probabilityTrue }),
        }),
      ],
    },
  ],
  batch: [
    {
      id: "batch",
      disclosure: "essential",
      title: () => t("props.batchSize"),
      fields: [
        batch({
          id: "size",
          label: () => t("props.batchSize"),
          control: number(contractRange(Batch.shape.size), { unit: "unit.entities" }),
          fromModel: (b) => b.size,
          toCommand: (size) => ({ size }),
        }),
      ],
    },
  ],
  split: [
    {
      id: "split",
      disclosure: "essential",
      title: () => t("props.copies"),
      fields: [
        split({
          id: "copies",
          label: () => t("props.copies"),
          hint: () => t("props.copiesHint"),
          control: number(contractRange(Split.shape.count)),
          fromModel: (b) => b.copies,
          toCommand: (copies) => ({ copies }),
        }),
      ],
    },
  ],
  transportLink: [
    {
      id: "movement",
      disclosure: "essential",
      title: () => t("props.movement"),
      fields: [
        transport({
          id: "speed",
          label: () => t("props.speed"),
          control: number(SPEED, { step: 0.1, unit: "unit.mps" }),
          fromModel: (b) => b.speed,
          toCommand: (speed) => ({ speed }),
        }),
        transport({
          id: "path",
          label: () => t("props.floorPath"),
          hint: () => t("props.floorPathHint"),
          control: floorPath(() => t("props.floorPathNone")),
          fromModel: (b) => b.path,
          toCommand: (path) => ({ path }),
        }),
        transport({
          id: "capacity",
          label: () => t("props.capacity"),
          control: bounded({ unit: "unit.entities" }),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
      ],
    },
  ],
  tableSource: [
    {
      id: "arrivals",
      disclosure: "essential",
      title: () => t("props.arrivals"),
      fields: [
        tableSource({
          id: "arrivals.kind",
          label: () => t("props.definedBy"),
          control: choice([
            { value: "trace", label: () => t("form.tableSource.trace") },
            { value: "rate", label: () => t("props.rate") },
          ]),
          fromModel: (b) => b.arrivals.kind,
          readOnly: (b) => t("form.tableSource.readOnly", { table: b.arrivals.table }),
        }),
      ],
    },
  ],
  conveyor: [
    {
      id: "belt",
      disclosure: "essential",
      title: () => t("props.belt"),
      fields: [
        conveyor({
          id: "accumulating",
          label: () => t("props.beltKind"),
          control: choice(
            [
              { value: "accumulating", label: () => t("props.beltAccumulating") },
              { value: "fixed", label: () => t("props.beltFixed") },
            ],
            "segmented",
          ),
          fromModel: (b) => (b.accumulating ? "accumulating" : "fixed"),
          toCommand: (kind) => ({ accumulating: kind === "accumulating" }),
        }),
        conveyor({
          id: "length",
          label: () => t("props.length"),
          visible: (b) => b.length !== "drawn",
          control: number(METRES, { step: 0.5, unit: "unit.m" }),
          fromModel: (b) => (b.length === "drawn" ? 0 : b.length),
          toCommand: (length) => ({ length }),
        }),
        conveyor({
          id: "length.drawn",
          label: () => t("props.length"),
          visible: (b) => b.length === "drawn",
          control: choice([{ value: "drawn", label: () => t("props.lengthDrawn") }]),
          fromModel: () => "drawn" as const,
          readOnly: () => t("props.lengthDrawnHint"),
        }),
        conveyor({
          id: "speed",
          label: () => t("props.speed"),
          control: number(SPEED, { step: 0.1, unit: "unit.mps" }),
          fromModel: (b) => b.speed,
          toCommand: (speed) => ({ speed }),
        }),
        conveyor({
          id: "itemLength",
          label: () => t("props.itemLength"),
          control: number(METRES, { step: 0.1, unit: "unit.m" }),
          fromModel: (b) => b.itemLength,
          toCommand: (itemLength) => ({ itemLength }),
        }),
        conveyor({
          id: "gap",
          label: () => t("props.gap"),
          control: number(GAP, { step: 0.1, unit: "unit.m" }),
          fromModel: (b) => b.gap,
          toCommand: (gap) => ({ gap }),
        }),
      ],
    },
    {
      id: "stations",
      disclosure: "more",
      title: () => t("props.stations"),
      summary: (b) =>
        b.stations.length === 0
          ? t("props.stationsNone")
          : t("props.stationsCount", { count: b.stations.length }),
      fields: [
        conveyor({
          id: "stations",
          label: () => t("props.stations"),
          control: stationList(),
          hint: (b) => (b.accumulating ? t("props.stationsHint") : t("props.stationsFixedHint")),
          fromModel: (b) => ({ stations: b.stations, accumulating: b.accumulating }),
          toCommand: (v) => ({ stations: v.stations }),
        }),
      ],
    },
    junctionSection(
      conveyor,
      (b) => b,
      (p) => p,
    ),
  ],
  transfer: [
    {
      id: "movement",
      disclosure: "essential",
      title: () => t("props.movement"),
      fields: [
        transfer({
          id: "device",
          label: () => t("props.device"),
          control: choice(
            [
              { value: "rightAngle", label: () => t("props.rightAngle") },
              { value: "turntable", label: () => t("props.turntable") },
            ],
            "segmented",
          ),
          fromModel: (b) => b.device,
          toCommand: (device) => ({ device }),
        }),
        transfer({
          id: "passTime",
          label: () => t("props.passTime"),
          control: duration(),
          fromModel: (b) => b.passTime,
          toCommand: (passTime) => ({ passTime }),
        }),
        transfer({
          id: "turnTime",
          label: () => t("props.turnTime"),
          control: duration(),
          fromModel: (b) => b.turnTime,
          toCommand: (turnTime) => ({ turnTime }),
        }),
      ],
    },
    junctionSection(
      transfer,
      (b) => b,
      (p) => p,
    ),
  ],
  storage: [
    {
      id: "slots",
      disclosure: "essential",
      title: () => t("props.capacity"),
      fields: [
        storage({
          id: "capacity",
          label: () => t("props.capacity"),
          control: bounded({ unit: "unit.slots" }),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
      ],
    },
  ],
  seize: [
    {
      id: "resources",
      disclosure: "essential",
      title: () => t("props.resourceSet"),
      fields: [
        seize({
          id: "resources",
          label: () => t("props.resources"),
          hint: (b, doc) => {
            if (!doc.order.some((id) => doc.blocks[id]?.kind === "resourcePool"))
              return t("props.addResourceNone");
            if (b.resources.length === 0) return t("props.seizeNone");
            const more = b.alternatives;
            return more > 0 ? t("props.seizeAlternatives", { count: more }) : undefined;
          },
          control: resources(),
          fromModel: (b) => b.resources,
          toCommand: (resources) => ({ resources }),
        }),
        seize({
          id: "capacity",
          label: () => t("props.waitingRoom"),
          control: bounded({ unit: "unit.entities" }),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
      ],
    },
    {
      id: "preemption",
      disclosure: "more",
      title: () => t("props.preemption"),
      summary: (b) => PREEMPTION.find((o) => o.value === b.preemption)?.label() ?? "",
      fields: [
        seize({
          id: "preemption",
          label: () => t("props.preemption"),
          hint: () => t("props.preemptionHint"),
          control: choice(PREEMPTION),
          fromModel: (b) => b.preemption,
          toCommand: (preemption) => ({ preemption }),
        }),
      ],
    },
  ],
  release: [
    {
      id: "release",
      disclosure: "essential",
      title: () => t("props.givesBack"),
      fields: [
        release({
          id: "pools",
          label: () => t("props.givesBack"),
          hint: (b) => (b.pools.length === 0 ? t("props.releaseAllHint") : undefined),
          control: poolList(() => t("node.releaseAll")),
          fromModel: (b) => b.pools,
          toCommand: (pools) => ({ pools }),
        }),
      ],
    },
  ],
  gate: [
    {
      id: "opens",
      disclosure: "essential",
      title: () => t("props.gateOpening"),
      fields: [
        gate({
          id: "control.mode",
          label: () => t("props.gateOpens"),
          control: choice(GATE_MODES, "segmented"),
          fromModel: (b) => b.control.mode,
          toCommand: (mode) => ({
            control:
              mode === "schedule"
                ? { mode, schedule: null }
                : { mode, interval: DEFAULT_TAKT, count: 1 },
          }),
        }),
        gate({
          id: "control.schedule",
          label: () => t("props.schedule"),
          visible: (b) => b.control.mode === "schedule",
          control: scheduleChoice(() => t("props.gateScheduleNone")),
          fromModel: (b) => (b.control.mode === "schedule" ? b.control.schedule : null),
          toCommand: (schedule) => ({ control: { mode: "schedule", schedule } }),
        }),
        gate({
          id: "control.interval",
          label: () => t("props.gateInterval"),
          hint: () => t("props.gateTaktHint"),
          visible: (b) => b.control.mode === "takt",
          control: duration(),
          fromModel: (b) => (b.control.mode === "takt" ? b.control.interval : DEFAULT_TAKT),
          toCommand: (interval, b) => ({
            control: {
              mode: "takt",
              interval,
              count: b.control.mode === "takt" ? b.control.count : 1,
            },
          }),
        }),
        gate({
          id: "count",
          label: () => t("props.gateCount"),
          visible: (b) => b.control.mode === "takt",
          control: number(contractRange(GateTakt.shape.count), { unit: "unit.entities" }),
          fromModel: (b) => (b.control.mode === "takt" ? b.control.count : 1),
          toCommand: (count, b) => ({
            control: {
              mode: "takt",
              count,
              interval: b.control.mode === "takt" ? b.control.interval : DEFAULT_TAKT,
            },
          }),
        }),
      ],
    },
  ],
  match: [
    {
      id: "pairs",
      disclosure: "essential",
      title: () => t("props.matchTypes"),
      fields: [
        match({
          id: "types.0",
          label: () => t("props.matchFirst"),
          control: entityTypeChoice(() => t("props.entityTypeNone")),
          fromModel: (b) => b.types[0],
          toCommand: (first, b) => ({ types: [first, b.types[1]] }),
        }),
        match({
          id: "types.1",
          label: () => t("props.matchSecond"),
          control: entityTypeChoice(() => t("props.entityTypeNone")),
          fromModel: (b) => b.types[1],
          toCommand: (second, b) => ({ types: [b.types[0], second] }),
        }),
        match({
          id: "key",
          label: () => t("props.matchKey"),
          hint: () => t("props.matchKeyHint"),
          control: matchKey(),
          fromModel: (b) => ({ types: b.types, key: b.key }),
          toCommand: ({ key }) => ({ key }),
        }),
        match({
          id: "capacity",
          label: () => t("props.matchCapacity"),
          control: bounded({ unit: "unit.entities" }),
          fromModel: (b) => b.capacity,
          toCommand: (capacity) => ({ capacity }),
        }),
      ],
    },
  ],
  assemble: [
    {
      id: "bom",
      disclosure: "essential",
      title: () => t("props.bom"),
      fields: [
        assemble({
          id: "parts",
          label: () => t("props.bomParts"),
          hint: (b) => (b.parts.length === 0 ? t("props.bomNone") : t("props.assembleHint")),
          control: billOfMaterials(),
          fromModel: (b) => b.parts,
          toCommand: (parts) => ({ parts }),
        }),
        assemble({
          id: "output",
          label: () => t("props.assemblyType"),
          control: entityTypeChoice(() => t("props.assemblyNew")),
          fromModel: (b) => b.output,
          toCommand: (output) => ({ output }),
        }),
      ],
    },
  ],
  unbatch: [
    {
      id: "counts",
      disclosure: "essential",
      title: () => t("props.exited"),
      fields: [
        unbatch({
          id: "exited",
          label: () => t("props.exited"),
          control: live.exited(),
          readOnly: () => t("props.countsReason"),
          fromModel: (b) => b.id,
        }),
      ],
    },
  ],
  assign: [
    {
      id: "assign",
      disclosure: "essential",
      title: () => t("props.assignTitle"),
      fields: [
        assign({
          id: "assign",
          label: () => t("props.assignSets"),
          control: assignments(),
          fromModel: (b) => b.assign,
          toCommand: (assign) => ({ assign }),
        }),
      ],
    },
    {
      id: "counts",
      disclosure: "essential",
      title: () => t("props.exited"),
      fields: [
        assign({
          id: "exited",
          label: () => t("props.exited"),
          control: live.exited(),
          readOnly: () => t("props.countsReason"),
          fromModel: (b) => b.id,
        }),
      ],
    },
  ],
  measureStart: [
    {
      id: "counts",
      disclosure: "essential",
      title: () => t("props.exited"),
      fields: [
        measureStart({
          id: "exited",
          label: () => t("props.exited"),
          control: live.exited(),
          readOnly: () => t("props.countsReason"),
          fromModel: (b) => b.id,
        }),
      ],
    },
  ],
  measureEnd: [
    {
      id: "starts",
      disclosure: "essential",
      title: () => t("props.measureFrom"),
      fields: [
        measureEnd({
          id: "starts",
          label: () => t("props.measureStarts"),
          control: measureStarts(),
          fromModel: (b) => b.starts,
          toCommand: (starts) => ({ starts }),
        }),
      ],
    },
    {
      id: "counts",
      disclosure: "essential",
      title: () => t("props.exited"),
      fields: [
        measureEnd({
          id: "exited",
          label: () => t("props.exited"),
          control: live.exited(),
          readOnly: () => t("props.countsReason"),
          fromModel: (b) => b.id,
        }),
      ],
    },
  ],
  sink: [
    {
      id: "counts",
      disclosure: "essential",
      title: () => t("props.exited"),
      fields: [
        sink({
          id: "exited",
          label: () => t("props.exited"),
          control: live.exited(),
          readOnly: () => t("props.countsReason"),
          fromModel: (b) => b.id,
        }),
      ],
    },
  ],
  fleet: FLEET_FORM,
  fleetTransport: FLEET_TRANSPORT_FORM,
};

/** Whether a section renders open: essential, or a "more" section holding a non-default value. */
export function sectionOpensByDefault<K extends BlockKind>(
  section: SectionSpec<K>,
  block: BlockOfKind<K>,
  doc: ModelDocument,
): boolean {
  if (section.disclosure === "essential") return true;
  const fresh = defaultBlock(block.kind, block.id, block.name) as BlockOfKind<K>;
  if (section.toggle && section.toggle.fromModel(block) !== section.toggle.fromModel(fresh))
    return true;
  return section.fields.some(
    (f) => !structurallyEqual(f.fromModel(block, doc), f.fromModel(fresh, doc)),
  );
}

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
