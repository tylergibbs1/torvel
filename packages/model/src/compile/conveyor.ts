import {
  beltLength,
  type DivertRule,
  type Layout,
  type Length,
  METRES_PER_LENGTH_UNIT,
  type MergeRule,
  type Model,
  type ModelObject,
  type ObjectId,
  type ObjectOfKind,
  type Speed,
} from "@torvel/contracts";
import type { EngineNodeOfKind } from "@torvel/engine";
import { reachableFrom } from "../graph.ts";
import { durationTicks, travelTicks } from "../ticks.ts";
import { type CompileContext, type FamilyFlowObject, must, type NodeCompilers } from "./context.ts";

// Compiles the conveyor family (packages/contracts/src/objects/conveyor.ts) to engine nodes.
// Belt positions are ticks of travel at the belt's speed (docs/simulation-semantics.md).

type Belt = ObjectOfKind<"conveyor">;
type Junction = Belt | ObjectOfKind<"transfer">;

export const metresOf = (l: { readonly value: number; readonly unit: Length["unit"] }): number =>
  l.value * METRES_PER_LENGTH_UNIT[l.unit];

/** Ticks a belt at `speed` takes to move `metres`, rounded half to even; null if too large. */
export function beltTicks(metres: number, speed: Speed): number | null {
  if (metres === 0) return 0;
  const t = travelTicks({ kind: "distance", distance: { value: metres, unit: "m" }, speed });
  return t?.kind === "constant" ? t.ticks : null;
}

/** The belt drawn for conveyor `id`, if the layout has one. */
export const drawnBelt = (layout: Layout | undefined, id: string) =>
  layout?.belts.find((b) => b.id === id);

/**
 * The model with every `"drawn"` conveyor length replaced by the drawn belt's length in metres,
 * so the compiler and the model hash see the resolved value. Validation has checked each belt.
 */
export function resolveBeltLengths(model: Model, layout: Layout | undefined): Model {
  if (!model.objects.some((o) => o.kind === "conveyor" && o.length === "drawn")) return model;
  return {
    ...model,
    objects: model.objects.map((o): ModelObject => {
      if (o.kind !== "conveyor" || o.length !== "drawn") return o;
      const belt = must(drawnBelt(layout, o.id), `${o.id} belt`);
      return { ...o, length: { value: beltLength(belt), unit: "m" } };
    }),
  };
}

const merge = (o: Junction, rule: MergeRule, cx: CompileContext) => ({
  rule: rule.kind,
  inputs: (rule.kind === "priority"
    ? rule.order
    : (cx.graph.inputs.get(o.id) ?? [])) as readonly ObjectId[],
});

/** For each object reachable from the outputs, the first output (in `to` order) leading there. */
function destinations(to: readonly string[], cx: CompileContext) {
  const routes = new Map<string, number>();
  for (const t of to) {
    const target = cx.node(t);
    for (const id of [...reachableFrom(cx.graph, [t])].sort())
      if (!routes.has(id)) routes.set(id, target);
  }
  return [...routes].map(([destination, target]) => ({ destination, target }));
}

function divert(
  o: Junction,
  rule: DivertRule | undefined,
  cx: CompileContext,
): EngineNodeOfKind<"conveyor">["divert"] {
  if (rule === undefined) return { kind: "single", target: cx.next(o) };
  switch (rule.kind) {
    case "roundRobin":
      return { kind: "roundRobin", targets: rule.to.map(cx.node) };
    case "condition":
      return {
        kind: "condition",
        cases: rule.cases.map((c, i) => ({
          when: cx.expr(c.when, `${o.id}.divert.cases[${i}].when`),
          target: cx.node(c.to),
        })),
        defaultTarget: cx.node(rule.default),
      };
    case "destination":
      return {
        kind: "destination",
        attributeIndexByType: cx.entityTypes.map((_, t) => cx.attrIndex(t, rule.attribute)),
        routes: destinations(rule.to, cx),
        defaultTarget: cx.node(rule.default),
      };
  }
}

export const CONVEYOR_COMPILERS: NodeCompilers<FamilyFlowObject<"conveyor">> = {
  conveyor: (o, cx) => {
    const metres = metresOf(must(o.length === "drawn" ? null : o.length, `${o.id}.length`));
    const ticks = (m: number, what: string) => must(beltTicks(m, o.speed), `${o.id}.${what}`);
    const stations = o.belt.stations
      .map((s, i) => ({
        position: ticks(metresOf(s.position), `belt.stations[${i}].position`),
        time: cx.timing(s.time, `${o.id}.belt.stations[${i}].time`),
        stopsBelt: o.belt.kind === "nonAccumulating" || ("stop" in s && s.stop === "belt"),
      }))
      .sort((a, b) => a.position - b.position);
    return {
      kind: "conveyor",
      id: o.id,
      accumulating: o.belt.kind === "accumulating",
      length: ticks(metres, "length"),
      pitch: ticks(metresOf(o.itemLength) + metresOf(o.gap), "pitch"),
      stations,
      merge: merge(o, o.merge, cx),
      divert: divert(o, o.divert, cx),
    };
  },
  transfer: (o, cx) => ({
    kind: "transfer",
    id: o.id,
    turntable: o.device === "turntable",
    passTime: must(durationTicks(o.passTime), `${o.id}.passTime`),
    turnTime: must(durationTicks(o.turnTime), `${o.id}.turnTime`),
    straight: o.straight,
    merge: merge(o, o.merge, cx),
    divert: divert(o, o.divert, cx),
  }),
};
