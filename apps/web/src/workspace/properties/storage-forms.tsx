import {
  type AngularSpeed,
  ObjectId as ContractObjectId,
  DEGREES_PER_SECOND_PER_ANGULAR_SPEED_UNIT,
  FloorLanes,
  type Length,
  Lift,
  METRES_PER_LENGTH_UNIT,
  METRES_PER_SECOND_PER_SPEED_UNIT,
  PickBatch,
  PickTour,
  RackFaces,
  RackHandling,
  type RackStructure,
  type Speed,
} from "@torvel/contracts";
import { objectId } from "../../data/types.ts";
import { t } from "../../locales/t.ts";
import {
  choice,
  contractRange,
  duration,
  kindChoice,
  type NumberRange,
  number,
} from "./controls.tsx";
import { fieldsFor, type SectionSpec } from "./form-spec.tsx";

// Properties of the storage family (packages/contracts/src/objects/storage.ts). Rules that read
// attributes or tables (class and zone put-away, order lines) are set through model.apply.

const rack = fieldsFor<"rack">();
const tour = fieldsFor<"pickTour">();
const crane = fieldsFor<"crane">();
const jib = fieldsFor<"jib">();
const lift = fieldsFor<"lift">();

const POSITIVE: NumberRange = { integer: false, min: 0.01, max: null };

const metresOf = (l: Length) => l.value * METRES_PER_LENGTH_UNIT[l.unit];
const mpsOf = (s: Speed) => s.value * METRES_PER_SECOND_PER_SPEED_UNIT[s.unit];
const m = (value: number): Length => ({ value, unit: "m" });
const mps = (value: number): Speed => ({ value, unit: "m/s" });
const degpsOf = (s: AngularSpeed) => s.value * DEGREES_PER_SECOND_PER_ANGULAR_SPEED_UNIT[s.unit];
const degps = (value: number): AngularSpeed => ({ value, unit: "deg/s" });

const MOTION = [
  { value: "simultaneous", label: () => t("form.storage.simultaneous") },
  { value: "sequential", label: () => t("form.storage.sequential") },
] as const;

/** A rack's structure in the other layout, keeping its aisles and widths. */
function restructure(s: RackStructure, kind: RackStructure["kind"]): RackStructure {
  if (s.kind === kind) return s;
  return s.kind === "rack"
    ? {
        kind: "floor",
        aisles: s.aisles,
        lanes: s.bays,
        laneDepth: 4,
        stack: 1,
        laneWidth: s.bayWidth,
        aisleWidth: s.aisleWidth,
        loadDepth: s.faceDepth,
      }
    : {
        kind: "rack",
        aisles: s.aisles,
        bays: s.lanes,
        levels: 4,
        slotsPerBay: 1,
        deep: "single",
        bayWidth: s.laneWidth,
        levelHeight: m(1.5),
        aisleWidth: s.aisleWidth,
        faceDepth: s.loadDepth,
      };
}

/** A count field of the structure that only one layout has. */
function structureCount(
  key: "bays" | "levels" | "slotsPerBay" | "lanes" | "laneDepth" | "stack",
  of: RackStructure["kind"],
  range: NumberRange,
) {
  return rack({
    id: `structure.${key}`,
    label: () => t(`form.rack.${key}`),
    visible: (b) => b.structure.kind === of,
    control: number(range),
    fromModel: (b) => ((b.structure as Record<string, unknown>)[key] as number | undefined) ?? 1,
    toCommand: (v, b) => ({ structure: { ...b.structure, [key]: v } as RackStructure }),
  });
}

const RACK_FORM: readonly SectionSpec<"rack">[] = [
  {
    id: "structure",
    disclosure: "essential",
    title: () => t("form.rack.structure"),
    fields: [
      rack({
        id: "structure.kind",
        label: () => t("form.rack.layout"),
        control: choice(
          [
            { value: "rack", label: () => t("form.rack.shelving") },
            { value: "floor", label: () => t("form.rack.floorLanes") },
          ],
          "segmented",
        ),
        fromModel: (b) => b.structure.kind,
        toCommand: (kind, b) => ({ structure: restructure(b.structure, kind) }),
      }),
      rack({
        id: "structure.aisles",
        label: () => t("form.rack.aisles"),
        control: number(contractRange(RackFaces.shape.aisles)),
        fromModel: (b) => b.structure.aisles,
        toCommand: (aisles, b) => ({ structure: { ...b.structure, aisles } }),
      }),
      structureCount("bays", "rack", contractRange(RackFaces.shape.bays)),
      structureCount("levels", "rack", contractRange(RackFaces.shape.levels)),
      structureCount("slotsPerBay", "rack", contractRange(RackFaces.shape.slotsPerBay)),
      rack({
        id: "structure.deep",
        label: () => t("form.rack.deep"),
        visible: (b) => b.structure.kind === "rack",
        control: choice(
          [
            { value: "single", label: () => t("form.rack.single") },
            { value: "double", label: () => t("form.rack.double") },
          ],
          "segmented",
        ),
        fromModel: (b) => (b.structure.kind === "rack" ? b.structure.deep : "single"),
        toCommand: (deep, b) => ({
          structure: b.structure.kind === "rack" ? { ...b.structure, deep } : b.structure,
        }),
      }),
      structureCount("lanes", "floor", contractRange(FloorLanes.shape.lanes)),
      structureCount("laneDepth", "floor", contractRange(FloorLanes.shape.laneDepth)),
      structureCount("stack", "floor", contractRange(FloorLanes.shape.stack)),
    ],
  },
  {
    id: "handling",
    disclosure: "essential",
    title: () => t("form.rack.handling"),
    fields: [
      rack({
        id: "handling.units",
        label: () => t("form.rack.units"),
        hint: () => t("form.rack.unitsHint"),
        control: number(contractRange(RackHandling.shape.units)),
        fromModel: (b) => b.handling.units,
        toCommand: (units, b) => ({ handling: { ...b.handling, units } }),
      }),
      ...(["horizontal", "vertical"] as const).map((key) =>
        rack({
          id: `handling.${key}`,
          label: () => t(`form.rack.${key}`),
          control: number(POSITIVE, { step: 0.1, unit: "unit.mps" }),
          fromModel: (b) => mpsOf(b.handling[key]),
          toCommand: (v, b) => ({ handling: { ...b.handling, [key]: mps(v) } }),
        }),
      ),
      rack({
        id: "handling.motion",
        label: () => t("form.storage.motion"),
        control: choice(MOTION, "segmented"),
        fromModel: (b) => b.handling.motion,
        toCommand: (motion, b) => ({ handling: { ...b.handling, motion } }),
      }),
      rack({
        id: "handling.handleTime",
        label: () => t("form.rack.handleTime"),
        assumption: "handling.handleTime",
        control: duration(),
        fromModel: (b) => b.handling.handleTime,
        toCommand: (handleTime, b) => ({ handling: { ...b.handling, handleTime } }),
      }),
    ],
  },
  {
    id: "rules",
    disclosure: "more",
    title: () => t("form.rack.rules"),
    fields: [
      rack({
        id: "putAway",
        label: () => t("form.rack.putAway"),
        visible: (b) => b.putAway.kind === "nearest" || b.putAway.kind === "random",
        control: choice(
          [
            { value: "nearest", label: () => t("form.rack.nearestFree") },
            { value: "random", label: () => t("form.rack.random") },
          ],
          "segmented",
        ),
        fromModel: (b) => (b.putAway.kind === "random" ? "random" : "nearest"),
        toCommand: (kind) => ({ putAway: { kind } }),
      }),
      rack({
        id: "putAway.byModel",
        label: () => t("form.rack.putAway"),
        visible: (b) => b.putAway.kind !== "nearest" && b.putAway.kind !== "random",
        control: choice([
          { value: "class", label: () => t("form.rack.byClass") },
          { value: "zone", label: () => t("form.rack.byZone") },
          { value: "expression", label: () => t("form.rack.byExpression") },
        ]),
        fromModel: (b) =>
          b.putAway.kind === "zone"
            ? "zone"
            : b.putAway.kind === "expression"
              ? "expression"
              : "class",
        readOnly: () => t("form.storage.byModel"),
      }),
      rack({
        id: "pick",
        label: () => t("form.rack.pick"),
        visible: (b) => b.pick.kind !== "attribute",
        control: choice([
          { value: "fifo", label: () => t("form.rack.fifo") },
          { value: "lifo", label: () => t("form.rack.lifo") },
          { value: "nearest", label: () => t("form.rack.nearestLoad") },
        ]),
        fromModel: (b) => (b.pick.kind === "attribute" ? "fifo" : b.pick.kind),
        toCommand: (kind) => ({ pick: { kind } }),
      }),
      rack({
        id: "pick.byModel",
        label: () => t("form.rack.pick"),
        visible: (b) => b.pick.kind === "attribute",
        control: choice([{ value: "attribute", label: () => t("form.rack.byAttribute") }]),
        fromModel: () => "attribute" as const,
        readOnly: () => t("form.storage.byModel"),
      }),
      rack({
        id: "blocked",
        label: () => t("form.rack.blocked"),
        hint: () => t("form.rack.blockedHint"),
        visible: (b) => b.structure.kind === "floor" || b.structure.deep === "double",
        control: choice(
          [
            { value: "wait", label: () => t("form.rack.blockedWait") },
            { value: "relocate", label: () => t("form.rack.blockedRelocate") },
          ],
          "segmented",
        ),
        fromModel: (b) => b.blocked,
        toCommand: (blocked) => ({ blocked }),
      }),
    ],
  },
];

const ROUTING = [
  { value: "sShape", label: () => t("form.pickTour.sShape") },
  { value: "largestGap", label: () => t("form.pickTour.largestGap") },
  { value: "nearestNeighbour", label: () => t("form.pickTour.nearestNeighbour") },
] as const;

const TOUR_FORM: readonly SectionSpec<"pickTour">[] = [
  {
    id: "tour",
    disclosure: "essential",
    title: () => t("form.pickTour.tour"),
    fields: [
      tour({
        id: "rack",
        label: () => t("form.pickTour.rack"),
        control: kindChoice("rack", () => t("form.pickTour.rackNone")),
        fromModel: (b) => objectId(b.rack),
        toCommand: (r) => (r === null ? {} : { rack: ContractObjectId.parse(r) }),
      }),
      tour({
        id: "routing",
        label: () => t("form.pickTour.routing"),
        hint: () => t("form.pickTour.routingHint"),
        control: choice(ROUTING),
        fromModel: (b) => b.routing,
        toCommand: (routing) => ({ routing }),
      }),
      tour({
        id: "pickers",
        label: () => t("form.pickTour.pickers"),
        control: number(contractRange(PickTour.shape.pickers)),
        fromModel: (b) => b.pickers,
        toCommand: (pickers) => ({ pickers }),
      }),
      tour({
        id: "speed",
        label: () => t("props.speed"),
        control: number(POSITIVE, { step: 0.1, unit: "unit.mps" }),
        fromModel: (b) => mpsOf(b.speed),
        toCommand: (v) => ({ speed: mps(v) }),
      }),
      tour({
        id: "batch.size",
        label: () => t("form.pickTour.batch"),
        hint: () => t("form.pickTour.batchHint"),
        control: number(contractRange(PickBatch.shape.size)),
        fromModel: (b) => b.batch.size,
        toCommand: (size, b) => ({ batch: { ...b.batch, size } }),
      }),
    ],
  },
  {
    id: "times",
    disclosure: "more",
    title: () => t("form.pickTour.times"),
    fields: (["pickTime", "setupTime"] as const).map((key) =>
      tour({
        id: key,
        label: () => t(`form.pickTour.${key}`),
        assumption: key,
        control: duration(),
        fromModel: (b) => b[key],
        toCommand: (d) => ({ [key]: d }),
      }),
    ),
  },
];

const CRANE_FORM: readonly SectionSpec<"crane">[] = [
  {
    id: "cranes",
    disclosure: "essential",
    title: () => t("form.crane.cranes"),
    fields: [
      crane({
        id: "support",
        label: () => t("form.crane.support"),
        control: choice(
          [
            { value: "overhead", label: () => t("form.crane.overhead") },
            { value: "gantry", label: () => t("form.crane.gantry") },
          ],
          "segmented",
        ),
        fromModel: (b) => b.support,
        toCommand: (support) => ({ support }),
      }),
      crane({
        id: "cranes",
        label: () => t("form.crane.count"),
        hint: () => t("form.crane.countHint"),
        control: choice(
          [
            { value: "1", label: () => t("form.crane.one") },
            { value: "2", label: () => t("form.crane.two") },
          ],
          "segmented",
        ),
        fromModel: (b) => (b.cranes === 2 ? "2" : "1"),
        toCommand: (v) => ({ cranes: v === "2" ? 2 : 1 }),
      }),
      ...(["bridge", "trolley", "hoist"] as const).map((key) =>
        crane({
          id: key,
          label: () => t(`form.crane.${key}`),
          control: number(POSITIVE, { step: 0.1, unit: "unit.mps" }),
          fromModel: (b) => mpsOf(b[key]),
          toCommand: (v) => ({ [key]: mps(v) }),
        }),
      ),
      crane({
        id: "motion",
        label: () => t("form.storage.motion"),
        control: choice(MOTION, "segmented"),
        fromModel: (b) => b.motion,
        toCommand: (motion) => ({ motion }),
      }),
    ],
  },
  {
    id: "hook",
    disclosure: "more",
    title: () => t("form.crane.hook"),
    fields: (["lift", "clearance"] as const).map((key) =>
      crane({
        id: key,
        label: () => t(`form.crane.${key}`),
        control: number(POSITIVE, { step: 0.5, unit: "unit.m" }),
        fromModel: (b) => metresOf(b[key]),
        toCommand: (v) => ({ [key]: m(v) }),
      }),
    ),
  },
];

const JIB_FORM: readonly SectionSpec<"jib">[] = [
  {
    id: "arm",
    disclosure: "essential",
    title: () => t("form.jib.arm"),
    fields: [
      jib({
        id: "slew",
        label: () => t("form.jib.slew"),
        control: number(POSITIVE, { step: 1, unit: "unit.degps" }),
        fromModel: (b) => degpsOf(b.slew),
        toCommand: (v) => ({ slew: degps(v) }),
      }),
      jib({
        id: "reach",
        label: () => t("form.jib.reach"),
        control: choice(
          [
            { value: "trolley", label: () => t("form.jib.trolley") },
            { value: "luff", label: () => t("form.jib.luff") },
          ],
          "segmented",
        ),
        fromModel: (b) => b.reach.kind,
        toCommand: (kind) => ({
          reach:
            kind === "trolley" ? { kind, speed: mps(0.5) } : { kind, speed: degps(5), boom: m(10) },
        }),
      }),
      jib({
        id: "reach.trolley",
        label: () => t("form.jib.trolleySpeed"),
        visible: (b) => b.reach.kind === "trolley",
        control: number(POSITIVE, { step: 0.1, unit: "unit.mps" }),
        fromModel: (b) => (b.reach.kind === "trolley" ? mpsOf(b.reach.speed) : 0),
        toCommand: (v) => ({ reach: { kind: "trolley", speed: mps(v) } }),
      }),
      jib({
        id: "reach.luff",
        label: () => t("form.jib.luffSpeed"),
        visible: (b) => b.reach.kind === "luff",
        control: number(POSITIVE, { step: 1, unit: "unit.degps" }),
        fromModel: (b) => (b.reach.kind === "luff" ? degpsOf(b.reach.speed) : 0),
        toCommand: (v, b) => ({
          reach: {
            kind: "luff",
            speed: degps(v),
            boom: b.reach.kind === "luff" ? b.reach.boom : m(10),
          },
        }),
      }),
      jib({
        id: "reach.boom",
        label: () => t("form.jib.boom"),
        visible: (b) => b.reach.kind === "luff",
        control: number(POSITIVE, { step: 0.5, unit: "unit.m" }),
        fromModel: (b) => (b.reach.kind === "luff" ? metresOf(b.reach.boom) : 0),
        toCommand: (v, b) => ({
          reach: {
            kind: "luff",
            speed: b.reach.kind === "luff" ? b.reach.speed : degps(5),
            boom: m(v),
          },
        }),
      }),
      jib({
        id: "hoist",
        label: () => t("form.crane.hoist"),
        control: number(POSITIVE, { step: 0.1, unit: "unit.mps" }),
        fromModel: (b) => mpsOf(b.hoist),
        toCommand: (v) => ({ hoist: mps(v) }),
      }),
      jib({
        id: "motion",
        label: () => t("form.storage.motion"),
        control: choice(MOTION, "segmented"),
        fromModel: (b) => b.motion,
        toCommand: (motion) => ({ motion }),
      }),
    ],
  },
  {
    id: "hook",
    disclosure: "more",
    title: () => t("form.crane.hook"),
    fields: [
      jib({
        id: "lift",
        label: () => t("form.crane.lift"),
        control: number(POSITIVE, { step: 0.5, unit: "unit.m" }),
        fromModel: (b) => metresOf(b.lift),
        toCommand: (v) => ({ lift: m(v) }),
      }),
    ],
  },
];

const LIFT_FORM: readonly SectionSpec<"lift">[] = [
  {
    id: "cabin",
    disclosure: "essential",
    title: () => t("form.lift.cabin"),
    fields: [
      lift({
        id: "cabin",
        label: () => t("form.lift.holds"),
        control: number(contractRange(Lift.shape.cabin), { unit: "unit.entities" }),
        fromModel: (b) => b.cabin,
        toCommand: (cabin) => ({ cabin }),
      }),
      lift({
        id: "speed",
        label: () => t("props.speed"),
        control: number(POSITIVE, { step: 0.1, unit: "unit.mps" }),
        fromModel: (b) => mpsOf(b.speed),
        toCommand: (v) => ({ speed: mps(v) }),
      }),
      lift({
        id: "doorTime",
        label: () => t("form.lift.doorTime"),
        assumption: "doorTime",
        control: duration(),
        fromModel: (b) => b.doorTime,
        toCommand: (doorTime) => ({ doorTime }),
      }),
    ],
  },
];

export const STORAGE_FORMS = {
  rack: RACK_FORM,
  pickTour: TOUR_FORM,
  crane: CRANE_FORM,
  jib: JIB_FORM,
  lift: LIFT_FORM,
};
