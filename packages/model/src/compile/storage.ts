import type { ObjectOfKind, PutAwayRule } from "@torvel/contracts";
import { type EngineNodeOfKind, roundHalfEven } from "@torvel/engine";
import {
  degreesPerSecond,
  metres,
  mps,
  type Slot,
  slotsOf,
  tripTicks,
} from "../storage/geometry.ts";
import { orderLines } from "../storage/orders.ts";
import { durationTicks } from "../ticks.ts";
import { type CompileContext, type FamilyFlowObject, must, type NodeCompilers } from "./context.ts";

// Compiles the storage family (packages/contracts/src/objects/storage.ts) to engine nodes:
// slots and trips resolved once here (docs/simulation-semantics.md, "Storage and lifting").

type Rack = ObjectOfKind<"rack">;
const ticks = (d: Parameters<typeof durationTicks>[0], what: string) =>
  must(durationTicks(d), what);

function putAway(
  o: Rack,
  rule: PutAwayRule,
  slots: readonly Slot[],
  byTrip: readonly number[],
  cx: CompileContext,
): EngineNodeOfKind<"rack">["putAway"] {
  switch (rule.kind) {
    case "nearest":
    case "random":
      return { kind: rule.kind };
    case "expression":
      return { kind: "expression", slot: cx.expr(rule.expr, `${o.id}.putAway.expr`) };
    case "class": {
      // Consecutive runs of the slots by trip, cut at each class's cumulative share.
      let cumulative = 0;
      let from = 0;
      const zones = rule.classes.map((c, i) => {
        cumulative += c.share;
        const to =
          i === rule.classes.length - 1
            ? byTrip.length
            : Math.min(byTrip.length, roundHalfEven(cumulative * byTrip.length));
        const zone = { value: c.value, slots: byTrip.slice(from, to) };
        from = to;
        return zone;
      });
      return { kind: "zoned", attributeIndexByType: attr(rule.attribute, cx), zones };
    }
    case "zone":
      return {
        kind: "zoned",
        attributeIndexByType: attr(rule.attribute, cx),
        zones: rule.zones.map((z) => ({
          value: z.value,
          slots: byTrip.filter((i) => {
            const s = slots[i] as Slot;
            const level = z.levels ?? { from: 1, to: Number.POSITIVE_INFINITY };
            return (
              s.aisle >= z.aisles.from &&
              s.aisle <= z.aisles.to &&
              s.level >= level.from &&
              s.level <= level.to
            );
          }),
        })),
      };
  }
}

const attr = (name: string, cx: CompileContext) =>
  cx.entityTypes.map((_, t) => cx.attrIndex(t, name));

export const STORAGE_COMPILERS: NodeCompilers<FamilyFlowObject<"storage">> = {
  rack: (o, cx) => {
    const slots = slotsOf(o.structure);
    const trips = slots.map((s) => tripTicks(s, o.handling));
    const byTrip = slots
      .map((_, i) => i)
      .sort((a, b) => (trips[a] ?? 0) - (trips[b] ?? 0) || a - b);
    return {
      kind: "rack",
      id: o.id,
      next: cx.next(o),
      slots: slots.map((s, i) => ({ trip: trips[i] as number, capacity: s.capacity })),
      byTrip,
      units: o.handling.units,
      handle: ticks(o.handling.handleTime, `${o.id}.handling.handleTime`),
      putAway: putAway(o, o.putAway, slots, byTrip, cx),
      pick:
        o.pick.kind === "attribute"
          ? { kind: "attribute", priority: cx.priority(o.pick) }
          : { kind: o.pick.kind },
      dwell: o.dwell === undefined ? null : cx.dist(o.dwell, `${o.id}.dwell`),
      relocate:
        o.blocked === "relocate"
          ? {
              places: slots.map(({ x, y, z }) => ({ x, y, z })),
              horizontal: mps(o.handling.horizontal),
              vertical: mps(o.handling.vertical),
              simultaneous: o.handling.motion === "simultaneous",
            }
          : null,
    };
  },
  pickTour: (o, cx) => {
    const read = orderLines(cx.model, o);
    const lines = must(read.ok ? read.lines : null, `${o.id} order lines`);
    return {
      kind: "pickTour",
      id: o.id,
      next: cx.next(o),
      aisles: lines.aisles,
      orderAttributeByType: attr(o.orderAttribute, cx),
      orders: lines.orders,
      routing: o.routing,
      batchSize: o.batch.size,
      maxWait:
        o.batch.maxWait === undefined ? null : ticks(o.batch.maxWait, `${o.id}.batch.maxWait`),
      pickers: o.pickers,
      speed: mps(o.speed),
      pickTime: ticks(o.pickTime, `${o.id}.pickTime`),
      setupTime: ticks(o.setupTime, `${o.id}.setupTime`),
    };
  },
  crane: (o, cx) => {
    const r = cx.storage.get(o.id);
    const places = must(r?.ok && "crane" in r ? r.crane : null, `${o.id} places`);
    return {
      kind: "crane",
      id: o.id,
      next: cx.next(o),
      cranes: o.cranes === 2 ? 2 : 1,
      runway: places.runway,
      span: places.span,
      clearance: metres(o.clearance),
      bridge: mps(o.bridge),
      trolley: mps(o.trolley),
      hoist: mps(o.hoist),
      lift: metres(o.lift),
      simultaneous: o.motion === "simultaneous",
      pickups: places.pickups,
      drop: places.drop,
    };
  },
  jib: (o, cx) => {
    const r = cx.storage.get(o.id);
    const places = must(r?.ok && "jib" in r ? r.jib : null, `${o.id} places`);
    return {
      kind: "jib",
      id: o.id,
      next: cx.next(o),
      slew: degreesPerSecond(o.slew),
      reach:
        o.reach.kind === "trolley"
          ? { kind: "trolley", speed: mps(o.reach.speed) }
          : { kind: "luff", speed: degreesPerSecond(o.reach.speed), boom: metres(o.reach.boom) },
      hoist: mps(o.hoist),
      lift: metres(o.lift),
      simultaneous: o.motion === "simultaneous",
      start: { r: places.reach / 2, phi: 0 },
      pickups: places.pickups,
      drop: places.drop,
    };
  },
  lift: (o, cx) => {
    const r = cx.storage.get(o.id);
    const levels = must(r?.ok && "lift" in r ? r.lift : null, `${o.id} levels`);
    return {
      kind: "lift",
      id: o.id,
      next: cx.next(o),
      cabin: o.cabin,
      start: levels.start,
      to: levels.to,
      inputs: levels.inputs,
      speed: mps(o.speed),
      door: ticks(o.doorTime, `${o.id}.doorTime`),
    };
  },
};
