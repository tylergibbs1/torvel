import { AMOUNT_UNITS, baseAmount, baseRatePerMs, type FlowRate } from "@torvel/contracts";
import type { BaseUnit } from "@torvel/engine";
import { type FluidObject, fluidGraph, networkDimensions, networksOf } from "../fluid.ts";
import { type CompileContext, type FamilyFlowObject, must, type NodeCompilers } from "./context.ts";

// Compiles the fluid family (packages/contracts/src/objects/fluid.ts) to engine nodes: amounts
// in base units (litres or kilograms), rates in base units per millisecond.

const rate = (r: FlowRate | undefined): number =>
  r === undefined ? Number.POSITIVE_INFINITY : baseRatePerMs(r);

type Networks = {
  readonly g: ReturnType<typeof fluidGraph>;
  readonly unitOf: ReadonlyMap<string, BaseUnit>;
};
const networksByModel = new WeakMap<object, Networks>();

function networks(cx: CompileContext): Networks {
  const cached = networksByModel.get(cx.model);
  if (cached !== undefined) return cached;
  const g = fluidGraph(cx.model);
  const dims = networkDimensions(g);
  const unitOf = new Map<string, BaseUnit>();
  for (const [id, net] of networksOf(g)) unitOf.set(id, dims.get(net) === "mass" ? "kg" : "L");
  const built = { g, unitOf };
  networksByModel.set(cx.model, built);
  return built;
}

/** What every fluid node carries: its base unit and the objects it sends fluid to. */
function links(o: FluidObject, cx: CompileContext): { unit: BaseUnit; fluidOut: number[] } {
  const { g, unitOf } = networks(cx);
  return {
    unit: must(unitOf.get(o.id), `${o.id} network`),
    fluidOut: (g.outputs.get(o.id) ?? []).map(cx.node),
  };
}

const index = (name: string | undefined, cx: CompileContext) =>
  name === undefined ? null : cx.entityTypes.map((_, t) => cx.attrIndex(t, name));

export const FLUID_COMPILERS: NodeCompilers<FamilyFlowObject<"fluid">> = {
  bulkSupply: (o, cx) => ({
    kind: "bulkSupply",
    id: o.id,
    ...links(o, cx),
    product: o.product,
    rate: rate(o.rate),
  }),
  bulkDrain: (o, cx) => ({ kind: "bulkDrain", id: o.id, ...links(o, cx), rate: rate(o.rate) }),
  tank: (o, cx) => {
    const capacity = baseAmount(o.capacity);
    const initial = o.initial === undefined ? 0 : baseAmount(o.initial);
    return {
      kind: "tank",
      id: o.id,
      ...links(o, cx),
      capacity,
      initial,
      product: initial > 0 ? must(o.product, `${o.id}.product`) : null,
      thresholds: o.thresholds.map((t) => ({
        kind: t.kind,
        level:
          t.kind === "high" || t.kind === "low"
            ? baseAmount(t.level)
            : t.kind === "full"
              ? capacity
              : 0,
        actions: t.actions.map((a) => ({ valve: cx.node(a.valve), opening: a.opening })),
      })),
    };
  },
  pipe: (o, cx) => ({
    kind: "pipe",
    id: o.id,
    ...links(o, cx),
    maxRate: baseRatePerMs(o.maxRate),
    priority: o.priority,
    line:
      o.line === undefined ? null : { volume: baseAmount(o.line.volume), product: o.line.product },
  }),
  valve: (o, cx) => ({
    kind: "valve",
    id: o.id,
    ...links(o, cx),
    maxRate: baseRatePerMs(o.maxRate),
    priority: o.priority,
    control:
      o.control.kind === "fixed"
        ? { kind: "fixed", opening: o.control.opening }
        : { kind: "expression", field: cx.expr(o.control.expr, `${o.id}.control.expr`) },
  }),
  blender: (o, cx) => {
    let parts = 0;
    for (const r of o.recipe) parts += r.parts;
    return {
      kind: "blender",
      id: o.id,
      ...links(o, cx),
      product: o.product,
      recipe: o.recipe.map((r) => ({ input: cx.node(r.input), share: r.parts / parts })),
      maxRate: rate(o.maxRate),
    };
  },
  filler: (o, cx) => {
    const amountIndex = index(o.amountAttribute, cx);
    return {
      kind: "filler",
      id: o.id,
      ...links(o, cx),
      next: cx.next(o),
      amount: baseAmount(o.amount),
      rate: baseRatePerMs(o.rate),
      amountAttribute:
        amountIndex === null ? null : { indexByType: amountIndex, value: o.amount.value },
      productAttribute: index(o.productAttribute, cx),
    };
  },
  discharger: (o, cx) => ({
    kind: "discharger",
    id: o.id,
    ...links(o, cx),
    next: cx.next(o),
    amount:
      o.amount.kind === "fixed"
        ? { kind: "fixed", base: baseAmount(o.amount.amount) }
        : {
            kind: "attribute",
            indexByType: must(index(o.amount.attribute, cx), `${o.id}.amount`),
            factor: AMOUNT_UNITS[o.amount.unit].base,
          },
    rate: baseRatePerMs(o.rate),
    product: o.product,
  }),
};
