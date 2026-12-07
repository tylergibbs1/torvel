import {
  Acceleration,
  Amount,
  AngularSpeed,
  Batch,
  Battery,
  CarGroup,
  ConveyorGap,
  Fleet,
  FloorLanes,
  FlowRate,
  GateTakt,
  Length,
  Lift,
  numberBounds,
  PickBatch,
  PickTour,
  PositiveAmount,
  Priority,
  Processor,
  RackFaces,
  RackHandling,
  ResourcePool,
  Speed,
  Split,
  ValveOpening,
} from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { BLOCK_KINDS, BLOCK_LABEL, type Block, objectId } from "../src/data/types.ts";
import { en } from "../src/locales/en.gen.ts";
import { defaultBlock } from "../src/state/document-ops.ts";
import type { NumberRange } from "../src/workspace/properties/controls.tsx";
import {
  applyPatch,
  FORMS,
  formFor,
  sectionOpensByDefault,
  toggleCommand,
} from "../src/workspace/properties/forms.tsx";

const doc = sampleDocument();
const samples: Block[] = [
  ...doc.order.flatMap((id) => (doc.blocks[id] ? [doc.blocks[id]] : [])),
  ...BLOCK_KINDS.map((k) => defaultBlock(k, objectId(`new_${k}`), k)),
];

describe("property forms", () => {
  it("has a form for every block kind", () => {
    for (const kind of BLOCK_KINDS) expect(FORMS[kind].length, kind).toBeGreaterThan(0);
  });

  it("leads every kind with one or two essential sections; the rest start collapsed", () => {
    for (const kind of BLOCK_KINDS) {
      const essential = FORMS[kind].filter((s) => s.disclosure === "essential");
      expect(essential.length, kind).toBeGreaterThanOrEqual(1);
      expect(essential.length, kind).toBeLessThanOrEqual(2);
      expect(FORMS[kind][0]?.disclosure, kind).toBe("essential");
    }
    const fresh = defaultBlock("processor", objectId("p"), "processor");
    const open = formFor(fresh)
      .filter((s) => sectionOpensByDefault(s, fresh, doc))
      .map((s) => s.id);
    expect(open).toEqual(["duration", "capacity"]);
  });

  it("opens a 'more' section that holds a value other than the default", () => {
    const withDowntime = doc.order
      .map((id) => doc.blocks[id])
      .find((b) => b?.kind === "processor" && b.downtime !== null);
    if (withDowntime?.kind !== "processor")
      throw new Error("sample has no processor with downtime");
    const downtime = formFor(withDowntime).find((s) => s.id === "downtime");
    if (!downtime) throw new Error("no downtime section");
    expect(sectionOpensByDefault(downtime, withDowntime, doc)).toBe(true);
  });

  it.each(samples.map((b) => [b.id, b] as const))(
    "%s: writing back a field's current value issues no command",
    (_, block) => {
      for (const section of formFor(block)) {
        for (const field of section.fields) {
          if (field.visible(block))
            expect(
              field.command(field.fromModel(block, doc), block, doc),
              `${block.kind}.${field.id}`,
            ).toBeNull();
        }
      }
    },
  );

  it("edits every fleet dispatch rule, priority and expression included", () => {
    const fleet = defaultBlock("fleet", objectId("agvs"), "AGVs");
    const field = (id: string) => {
      const f = formFor(fleet)
        .flatMap((s) => s.fields)
        .find((x) => x.id === id);
      if (!f) throw new Error(`no field ${id}`);
      return f;
    };
    const set = <B extends typeof fleet>(b: B, id: string, value: unknown): B => {
      const c = field(id).command(value, b, doc);
      if (!c) throw new Error(`${id} made no command`);
      return applyPatch(b, c.patch) as B;
    };
    const byPriority = set(fleet, "dispatch", "priority");
    expect(byPriority.dispatch).toMatchObject({ kind: "priority" });
    expect(field("dispatch.attribute").readOnlyReason(byPriority, doc)).toBeNull();
    const lowest = set(
      set(byPriority, "dispatch.attribute", "due"),
      "dispatch.order",
      "lowestFirst",
    );
    expect(lowest.dispatch).toEqual({
      kind: "priority",
      priority: { attribute: "due", order: "lowestFirst" },
    });
    const byExpression = set(lowest, "dispatch", "expression");
    expect(field("dispatch.expr").visible(byExpression)).toBe(true);
    expect(set(byExpression, "dispatch.expr", "due - now").dispatch).toEqual({
      kind: "expression",
      expr: "due - now",
    });
  });

  it("builds a block.update command from the Downtime header switch", () => {
    const block = doc.order
      .map((id) => doc.blocks[id])
      .find((b) => b?.kind === "processor" && b.downtime !== null);
    if (block?.kind !== "processor") throw new Error("sample has no processor with downtime");
    const section = formFor(block).find((s) => s.id === "downtime");
    if (!section) throw new Error("no downtime section");
    expect(toggleCommand(section, true, block)).toBeNull();
    const command = toggleCommand(section, false, block);
    expect(command).toMatchObject({ command: "block.update", object: block.id, kind: "processor" });
    if (!command) throw new Error("no command");
    const next = applyPatch(block, command.patch);
    expect(next.downtime).toBeNull();
    expect(section.fields.filter((f) => f.visible(next))).toEqual([]);
  });
});

/**
 * The form copy rules from docs/audits/states.md §3.1 and §3.5, checked for every kind so an echo
 * label, a fake unit or a label that cannot fit its column fails here, not in review.
 */
/** Every field of every kind, with the kind erased: the copy rules read labels only. */
const allFields = BLOCK_KINDS.flatMap((kind) =>
  (
    FORMS[kind] as readonly {
      fields: readonly { id: string; label(): string; segments: readonly string[] }[];
    }[]
  ).flatMap((s) =>
    s.fields.map((f) => ({ kind, id: f.id, label: f.label(), segments: f.segments })),
  ),
);

describe("property form copy", () => {
  const sections = BLOCK_KINDS.flatMap((kind) =>
    FORMS[kind].map((s) => [kind, s.id, s.title(), s.fields.map((f) => f.label())] as const),
  );

  it.each(sections)(
    "%s.%s: the section title is not a kind and not a field's label when the section has several",
    (kind, _, title, labels) => {
      expect(title).not.toBe(BLOCK_LABEL[kind]);
      if (labels.length > 1) expect(labels).not.toContain(title);
    },
  );

  it("no field label repeats an option of a segmented control in its section", () => {
    for (const kind of BLOCK_KINDS)
      for (const section of FORMS[kind]) {
        const segments = section.fields.flatMap((f) => f.segments);
        for (const f of section.fields)
          expect(segments, `${kind}.${f.id}`).not.toContain(f.label());
      }
  });

  it("segment labels fit a third of the control column (12 characters)", () => {
    for (const f of allFields)
      for (const label of f.segments)
        expect(label.length, `${f.kind}.${f.id}`).toBeLessThanOrEqual(12);
  });

  it("every label fits two lines of the 96 px column", () => {
    // 12 px Inter averages about 6.4 px a character: 15 characters a line, no unbreakable word longer.
    for (const f of allFields) {
      expect(f.label.length, `${f.kind}.${f.id}`).toBeLessThanOrEqual(30);
      for (const word of f.label.split(/\s+/))
        expect(word.length, `${f.kind}.${f.id}: "${word}"`).toBeLessThanOrEqual(15);
    }
  });
});

describe("number fields and the contract", () => {
  /** Every number field that writes a contract number, with that number's schema. */
  const STORED = {
    "processor.servers": Processor.shape.capacity,
    "resourcePool.capacity": ResourcePool.shape.capacity,
    "batch.size": Batch.shape.size,
    "split.copies": Split.shape.count,
    "gate.count": GateTakt.shape.count,
    "transportLink.speed": Speed.shape.value,
    "conveyor.speed": Speed.shape.value,
    "conveyor.length": Length.shape.value,
    "conveyor.itemLength": Length.shape.value,
    "conveyor.gap": ConveyorGap.shape.value,
    "resourcePool.movement.speed": Speed.shape.value,
    "fleet.vehicles": Fleet.shape.vehicles,
    "fleet.loads": Fleet.shape.loads,
    "fleet.vehicle.speed": Speed.shape.value,
    "fleet.vehicle.acceleration": Acceleration.shape.value,
    "fleet.vehicle.deceleration": Acceleration.shape.value,
    "fleet.battery.usePerKm": Battery.shape.usePerKm,
    "fleet.battery.chargeRate": Battery.shape.chargeRate,
    "fleet.battery.rechargeBelow": Battery.shape.rechargeBelow,
    "fleet.battery.chargeTo": Battery.shape.chargeTo,
    "fleet.battery.chargers": Battery.shape.chargers,
    "rack.structure.aisles": RackFaces.shape.aisles,
    "rack.structure.bays": RackFaces.shape.bays,
    "rack.structure.levels": RackFaces.shape.levels,
    "rack.structure.slotsPerBay": RackFaces.shape.slotsPerBay,
    "rack.structure.lanes": FloorLanes.shape.lanes,
    "rack.structure.laneDepth": FloorLanes.shape.laneDepth,
    "rack.structure.stack": FloorLanes.shape.stack,
    "rack.handling.units": RackHandling.shape.units,
    "rack.handling.horizontal": Speed.shape.value,
    "rack.handling.vertical": Speed.shape.value,
    "pickTour.pickers": PickTour.shape.pickers,
    "pickTour.batch.size": PickBatch.shape.size,
    "pickTour.speed": Speed.shape.value,
    "crane.bridge": Speed.shape.value,
    "crane.trolley": Speed.shape.value,
    "crane.hoist": Speed.shape.value,
    "crane.lift": Length.shape.value,
    "crane.clearance": Length.shape.value,
    "jib.slew": AngularSpeed.shape.value,
    "jib.reach.trolley": Speed.shape.value,
    "jib.reach.luff": AngularSpeed.shape.value,
    "jib.reach.boom": Length.shape.value,
    "jib.hoist": Speed.shape.value,
    "jib.lift": Length.shape.value,
    "lift.cabin": Lift.shape.cabin,
    "lift.speed": Speed.shape.value,
    "tank.capacity": PositiveAmount.shape.value,
    "tank.initial": Amount.shape.value,
    "pipe.line.volume": PositiveAmount.shape.value,
    "filler.amount": PositiveAmount.shape.value,
    "discharger.amount": PositiveAmount.shape.value,
    "pipe.maxRate": FlowRate.shape.value,
    "valve.maxRate": FlowRate.shape.value,
    "filler.rate": FlowRate.shape.value,
    "discharger.rate": FlowRate.shape.value,
    "bulkSupply.rate": FlowRate.shape.value,
    "bulkDrain.rate": FlowRate.shape.value,
    "blender.maxRate": FlowRate.shape.value,
    "pipe.priority": Priority,
    "valve.priority": Priority,
    "valve.control.opening": ValveOpening,
    "train.locomotive.speed": Speed.shape.value,
    "train.locomotive.acceleration": Acceleration.shape.value,
    "train.locomotive.deceleration": Acceleration.shape.value,
    "train.locomotive.length": Length.shape.value,
    "train.cars.count": CarGroup.shape.count,
    "train.cars.length": Length.shape.value,
    "train.cars.capacity": CarGroup.shape.capacity,
  } as const;

  it("every number field is listed here or is a converted value", () => {
    const numbers = BLOCK_KINDS.flatMap((kind) =>
      FORMS[kind].flatMap((s) =>
        (s.fields as readonly { id: string; range: unknown }[])
          .filter((f) => f.range !== null)
          .map((f) => `${kind}.${f.id}`),
      ),
    );
    expect(numbers.sort()).toEqual(
      [...Object.keys(STORED), "source.arrivals.rate", "router.probabilityTrue"].sort(),
    );
  });

  it.each(Object.entries(STORED))("%s accepts only what the contract accepts", (key, schema) => {
    const dot = key.indexOf(".");
    const kind = key.slice(0, dot) as (typeof BLOCK_KINDS)[number];
    const id = key.slice(dot + 1);
    const field = (
      FORMS[kind] as readonly { fields: readonly { id: string; range: NumberRange | null }[] }[]
    )
      .flatMap((s) => s.fields)
      .find((f) => f.id === id);
    const range = field?.range;
    if (!range) throw new Error(`${key} is not a number field`);
    const contract = numberBounds(schema);
    expect(range.integer).toBe(contract.integer);
    expect(range.min).not.toBeNull();
    if (contract.min !== null) expect(range.min).toBeGreaterThanOrEqual(contract.min);
    if (contract.above !== null) expect(range.min).toBeGreaterThan(contract.above);
    if (contract.max !== null) expect(range.max).toBe(contract.max);
  });
});

describe("message catalogue", () => {
  /** Units a field may show. Anything else under `unit.` is a fake unit ("true", "×", "parallel"). */
  const REAL_UNITS = new Set([
    ...["entities", "per hour", "m/s", "km/h", "s", "slots", "m", "runs", "vehicles"],
    ...["m/s²", "%", "% per hour", "% per km", "°/s"],
  ]);

  it("holds only real units under unit.", () => {
    for (const [key, value] of Object.entries(en))
      if (key.startsWith("unit.")) expect(REAL_UNITS, key).toContain(value);
  });

  it("holds no model data dressed as copy", () => {
    // A value message with nothing to fill in is a constant pretending to be the model's
    // ("props.horizonValue": "8 h"). Model values are read from the project, never the catalogue.
    const constants = Object.entries(en)
      .filter(
        ([key, text]) => /Value$/.test(key) && typeof text === "string" && !text.includes("{"),
      )
      .map(([key]) => key);
    expect(constants).toEqual([]);
  });
});
