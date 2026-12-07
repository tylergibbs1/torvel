import {
  CarGroup,
  METRES_PER_LENGTH_UNIT,
  METRES_PER_SECOND_PER_SPEED_UNIT,
} from "@torvel/contracts";
import { Select } from "@torvel/ui";
import type { Distribution } from "../../data/distribution.ts";
import { railYards, trackLength } from "../../data/rail.ts";
import type { BlockOfKind, ModelDocument, ObjectId } from "../../data/types.ts";
import { trimmed } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import {
  bounded,
  type Control,
  choice,
  contractRange,
  distribution,
  kindChoice,
  type NumberRange,
  number,
} from "./controls.tsx";
import { fieldsFor, type SectionSpec } from "./form-spec.tsx";

// Properties of the rail family: a yard's tracks are drawn and edited in Layout (each track
// and switch has its own Properties there); a train's start, locomotive and cars, and a Rail
// Transport's tracks are edited here.

const NONE = "";
const SPEED: NumberRange = { integer: false, min: 0.01, max: null };
const ACCELERATION: NumberRange = { integer: false, min: 0.01, max: 20 };
const LENGTH: NumberRange = { integer: false, min: 0.1, max: null };
const COUNT = contractRange(CarGroup.shape.count);
const SEATS = contractRange(CarGroup.shape.capacity);

const m = (l: { value: number; unit: "m" | "mm" }) => l.value * METRES_PER_LENGTH_UNIT[l.unit];
const metres = (value: number) => ({ value, unit: "m" as const });

/** A value the model works out, shown as text and never edited here. */
const readout = (): Control<string> => ({
  render: ({ value, handle }) => <span data-handle={handle}>{value}</span>,
  display: (value) => value,
});

/** A track of any yard in the model, by id, or none yet. */
const trackChoice = (none: () => string): Control<string | null> => ({
  render: ({ value, onChange, label, handle, doc }) => (
    <Select<string>
      aria-label={label}
      data-handle={handle}
      value={value ?? NONE}
      onValueChange={(v) => onChange(v === NONE ? null : v)}
      items={[
        { value: NONE, label: none() },
        ...railYards(doc).flatMap((y) =>
          y.tracks.map((tr) => ({
            value: tr.id,
            label: t("rail.trackOption", { track: tr.id, metres: trimmed(trackLength(y, tr)) }),
          })),
        ),
      ]}
    />
  ),
  display: (value) => value ?? none(),
});

type Start = BlockOfKind<"train">["start"];
const startKey = (s: Start) => (s === null ? NONE : `${s.track}>${s.facing}`);

/** Where a train stands: a track and the end its locomotive faces. */
const startChoice = (): Control<Start> => ({
  render: ({ value, onChange, label, handle, doc }) => (
    <Select<string>
      aria-label={label}
      data-handle={handle}
      value={startKey(value)}
      onValueChange={(v) => {
        const [track, facing] = v.split(">");
        onChange(track && facing ? { track, facing } : null);
      }}
      items={[
        { value: NONE, label: t("rail.noStart") },
        ...railYards(doc).flatMap((y) =>
          y.tracks.flatMap((tr) =>
            [tr.to, tr.from].map((end) => ({
              value: `${tr.id}>${end}`,
              label: t("rail.startOption", { track: tr.id, node: end }),
            })),
          ),
        ),
      ]}
    />
  ),
  display: (value) =>
    value === null
      ? t("rail.noStart")
      : t("rail.startOption", { track: value.track, node: value.facing }),
});

const yard = fieldsFor<"railYard">();
const train = fieldsFor<"train">();
const carry = fieldsFor<"railTransport">();

const drawInLayout = () => t("rail.drawInLayout");

export const RAIL_YARD_FORM: readonly SectionSpec<"railYard">[] = [
  {
    id: "network",
    disclosure: "essential",
    title: () => t("rail.network"),
    fields: [
      yard({
        id: "tracks",
        label: () => t("rail.tracks"),
        control: readout(),
        fromModel: (b) =>
          t("rail.tracksSummary", {
            count: b.tracks.length,
            metres: trimmed(Math.round(b.tracks.reduce((s, tr) => s + trackLength(b, tr), 0))),
          }),
        readOnly: drawInLayout,
      }),
      yard({
        id: "switches",
        label: () => t("rail.switches"),
        control: readout(),
        fromModel: (b) => String(b.switches.length),
        readOnly: drawInLayout,
      }),
    ],
  },
];

type Loco = BlockOfKind<"train">["locomotive"];
const LOCO_FIELDS = [
  { key: "speed", range: SPEED, unit: "unit.mps" },
  { key: "acceleration", range: ACCELERATION, unit: "unit.mps2" },
  { key: "deceleration", range: ACCELERATION, unit: "unit.mps2" },
] as const;

const locoValue = (l: Loco, key: (typeof LOCO_FIELDS)[number]["key"]) =>
  key === "speed" ? l.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[l.speed.unit] : l[key].value;

const withLoco = (l: Loco, key: (typeof LOCO_FIELDS)[number]["key"], v: number): Loco =>
  key === "speed"
    ? { ...l, speed: { value: v, unit: "m/s" } }
    : { ...l, [key]: { value: v, unit: "m/s2" } };

type Cars = BlockOfKind<"train">["cars"];
/** The form edits one group of identical cars; a model with several shows the first. */
const carsOf = (b: BlockOfKind<"train">) =>
  b.cars[0] ?? { count: 1, length: metres(15), capacity: 1 };
const withCars = (c: ReturnType<typeof carsOf>): Cars => [c];

type Step = BlockOfKind<"train">["itinerary"][number];
const nameOf = (doc: ModelDocument, id: string) => doc.blocks[id as ObjectId]?.name ?? id;

/** One step in a few words; a new step kind does not compile until it has its words. */
const STEP_TEXT: {
  [K in Step["kind"]]: (s: Extract<Step, { kind: K }>, doc: ModelDocument) => string;
} = {
  move: (s) => t("rail.step.move", { track: s.track }),
  couple: (s) => t("rail.step.couple", { track: s.track }),
  load: (s, doc) => t("rail.step.load", { at: nameOf(doc, s.transport) }),
  unload: (s, doc) => t("rail.step.unload", { at: nameOf(doc, s.transport) }),
  wait: (s) => t("rail.step.wait", { time: `${trimmed(s.time.value)} ${s.time.unit}` }),
  decouple: (s) => t("rail.step.decouple", { count: s.cars }),
};
const stepText = <K extends Step["kind"]>(s: Extract<Step, { kind: K }>, doc: ModelDocument) =>
  (STEP_TEXT[s.kind as K] as (s: Extract<Step, { kind: K }>, doc: ModelDocument) => string)(s, doc);

const stepsSummary = (b: BlockOfKind<"train">, doc: ModelDocument) =>
  b.itinerary.length === 0
    ? t("rail.noSteps")
    : b.itinerary.map((s) => stepText(s, doc)).join(" · ");

export const TRAIN_FORM: readonly SectionSpec<"train">[] = [
  {
    id: "where",
    disclosure: "essential",
    title: () => t("rail.runsOn"),
    fields: [
      train({
        id: "yard",
        label: () => t("rail.yard"),
        control: kindChoice("railYard", () => t("rail.noYard")),
        fromModel: (b) => b.yard,
        toCommand: (yard) => ({ yard }),
      }),
      train({
        id: "start",
        label: () => t("rail.start"),
        hint: () => t("rail.startHint"),
        control: startChoice(),
        fromModel: (b) => b.start,
        toCommand: (start) => ({ start }),
      }),
      train({
        id: "itinerary",
        label: () => t("rail.itinerary"),
        control: readout(),
        fromModel: (b, doc) => stepsSummary(b, doc),
        readOnly: () => t("rail.itineraryByModel"),
      }),
      train({
        id: "repeat",
        label: () => t("rail.atEnd"),
        control: choice(
          [
            { value: "once", label: () => t("rail.once") },
            { value: "repeat", label: () => t("rail.repeat") },
          ],
          "segmented",
        ),
        fromModel: (b) => (b.repeat ? "repeat" : "once"),
        toCommand: (v) => ({ repeat: v === "repeat" }),
      }),
    ],
  },
  {
    id: "locomotive",
    disclosure: "more",
    title: () => t("rail.locomotive"),
    fields: [
      ...LOCO_FIELDS.map(({ key, range, unit }) =>
        train({
          id: `locomotive.${key}`,
          label: () => t(`rail.${key}`),
          control: number(range, { step: 0.1, unit }),
          fromModel: (b) => locoValue(b.locomotive, key),
          toCommand: (v, b) => ({ locomotive: withLoco(b.locomotive, key, v) }),
        }),
      ),
      train({
        id: "locomotive.length",
        label: () => t("rail.length"),
        control: number(LENGTH, { step: 1, unit: "unit.m" }),
        fromModel: (b) => m(b.locomotive.length),
        toCommand: (v, b) => ({ locomotive: { ...b.locomotive, length: metres(v) } }),
      }),
    ],
  },
  {
    id: "cars",
    disclosure: "essential",
    title: () => t("rail.cars"),
    fields: [
      train({
        id: "cars.count",
        label: () => t("rail.carCount"),
        control: number(COUNT),
        fromModel: (b) => carsOf(b).count,
        toCommand: (count, b) => ({ cars: withCars({ ...carsOf(b), count }) }),
      }),
      train({
        id: "cars.length",
        label: () => t("rail.carLength"),
        visible: (b) => b.cars.length > 0,
        control: number(LENGTH, { step: 1, unit: "unit.m" }),
        fromModel: (b) => m(carsOf(b).length),
        toCommand: (v, b) => ({ cars: withCars({ ...carsOf(b), length: metres(v) }) }),
      }),
      train({
        id: "cars.capacity",
        label: () => t("rail.carCapacity"),
        visible: (b) => b.cars.length > 0,
        control: number(SEATS, { unit: "unit.entities" }),
        fromModel: (b) => carsOf(b).capacity,
        toCommand: (capacity, b) => ({ cars: withCars({ ...carsOf(b), capacity }) }),
      }),
    ],
  },
];

const DEFAULT_HANDLING: Distribution = { kind: "constant", value: 30, unit: "s" };

export const RAIL_TRANSPORT_FORM: readonly SectionSpec<"railTransport">[] = [
  {
    id: "carry",
    disclosure: "essential",
    title: () => t("rail.carrying"),
    fields: [
      carry({
        id: "yard",
        label: () => t("rail.yard"),
        control: kindChoice("railYard", () => t("rail.noYard")),
        fromModel: (b) => b.yard,
        toCommand: (yard) => ({ yard }),
      }),
      ...(["loadTrack", "unloadTrack"] as const).map((key) =>
        carry({
          id: key,
          label: () => t(`rail.${key}`),
          control: trackChoice(() => t("rail.noTrack")),
          fromModel: (b) => b[key],
          toCommand: (track) => ({ [key]: track }),
        }),
      ),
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
    title: () => t("rail.handling"),
    toggle: {
      fromModel: (b) => b.loadTime !== null || b.unloadTime !== null,
      off: () => t("rail.handlingOff"),
      toCommand: (on) =>
        on
          ? { loadTime: DEFAULT_HANDLING, unloadTime: DEFAULT_HANDLING }
          : { loadTime: null, unloadTime: null },
    },
    fields: (["loadTime", "unloadTime"] as const).map((key) =>
      carry({
        id: key,
        label: () => t(`rail.${key}`),
        assumption: key,
        visible: (b) => b.loadTime !== null || b.unloadTime !== null,
        control: distribution(),
        fromModel: (b) => b[key] ?? DEFAULT_HANDLING,
        toCommand: (d) => ({ [key]: d }),
      }),
    ),
  },
];
