import {
  type AmountDimension,
  amountDimension,
  type Connection,
  type FluidKind,
  isConduitKind,
  isFluidKind,
  isFluidOnlyObject,
  type Model,
  type ModelObject,
  type ObjectOfKind,
  rateDimension,
} from "@torvel/contracts";

// The fluid network of a model (docs/simulation-semantics.md, "Fluid and bulk"): connections
// that touch a tank, pipe, valve, supply, drain or blender carry fluid, not entities.

/** Whether `c` carries fluid: one of its ends carries nothing else. */
function isFluidConnection(
  c: Pick<Connection, "from" | "to">,
  byId: ReadonlyMap<string, ModelObject>,
): boolean {
  const from = byId.get(c.from);
  const to = byId.get(c.to);
  return (
    (from !== undefined && isFluidOnlyObject(from)) || (to !== undefined && isFluidOnlyObject(to))
  );
}

export interface FluidGraph {
  /** Fluid objects in model order. */
  readonly objects: readonly FluidObject[];
  readonly byId: ReadonlyMap<string, ModelObject>;
  /** Fluid connections in model order. */
  readonly connections: readonly Connection[];
  readonly outputs: ReadonlyMap<string, readonly string[]>;
  readonly inputs: ReadonlyMap<string, readonly string[]>;
}

export type FluidObject = ObjectOfKind<FluidKind>;

const isFluidObject = (o: ModelObject): o is FluidObject => isFluidKind(o.kind);

export function fluidGraph(model: Model): FluidGraph {
  const byId = new Map<string, ModelObject>(model.objects.map((o) => [o.id, o]));
  const objects = model.objects.filter(isFluidObject);
  const connections = model.connections.filter((c) => isFluidConnection(c, byId));
  const outputs = new Map<string, string[]>(objects.map((o) => [o.id, []]));
  const inputs = new Map<string, string[]>(objects.map((o) => [o.id, []]));
  for (const c of connections) {
    outputs.get(c.from)?.push(c.to);
    inputs.get(c.to)?.push(c.from);
  }
  return { objects, byId, connections, outputs, inputs };
}

export const isConduit = (o: ModelObject): o is ObjectOfKind<"pipe" | "valve"> =>
  isConduitKind(o.kind);

/** The dimension each unit of `o` measures, in field order (empty for none). */
export function unitDimensions(o: FluidObject): { field: string; dimension: AmountDimension }[] {
  const amount = (field: string, unit: Parameters<typeof amountDimension>[0]) => ({
    field,
    dimension: amountDimension(unit),
  });
  const rate = (field: string, unit: Parameters<typeof rateDimension>[0]) => ({
    field,
    dimension: rateDimension(unit),
  });
  switch (o.kind) {
    case "bulkSupply":
    case "bulkDrain":
      return o.rate === undefined ? [] : [rate("rate", o.rate.unit)];
    case "tank":
      return [
        amount("capacity", o.capacity.unit),
        ...(o.initial === undefined ? [] : [amount("initial", o.initial.unit)]),
        ...o.thresholds.flatMap((t, i) =>
          t.kind === "high" || t.kind === "low"
            ? [amount(`thresholds[${i}].level`, t.level.unit)]
            : [],
        ),
      ];
    case "pipe":
      return [
        rate("maxRate", o.maxRate.unit),
        ...(o.line === undefined ? [] : [amount("line.volume", o.line.volume.unit)]),
      ];
    case "valve":
      return [rate("maxRate", o.maxRate.unit)];
    case "blender":
      return o.maxRate === undefined ? [] : [rate("maxRate", o.maxRate.unit)];
    case "filler":
      return [amount("amount", o.amount.unit), rate("rate", o.rate.unit)];
    case "discharger":
      return [
        amount("amount", o.amount.kind === "fixed" ? o.amount.amount.unit : o.amount.unit),
        rate("rate", o.rate.unit),
      ];
  }
}

/** Each fluid object's network (connected parts, ignoring direction), as the first member's id. */
export function networksOf(g: FluidGraph): Map<string, string> {
  const root = new Map<string, string>();
  for (const o of g.objects) {
    if (root.has(o.id)) continue;
    const stack = [o.id as string];
    root.set(o.id, o.id);
    for (let id = stack.pop(); id !== undefined; id = stack.pop())
      for (const next of [...(g.outputs.get(id) ?? []), ...(g.inputs.get(id) ?? [])])
        if (!root.has(next)) {
          root.set(next, o.id);
          stack.push(next);
        }
  }
  return root;
}

/** The dimension of each network (by its first member's id): the first unit found in it. */
export function networkDimensions(g: FluidGraph): Map<string, AmountDimension> {
  const nets = networksOf(g);
  const out = new Map<string, AmountDimension>();
  for (const o of g.objects) {
    const net = nets.get(o.id) as string;
    const first = unitDimensions(o)[0];
    if (first !== undefined && !out.has(net)) out.set(net, first.dimension);
  }
  return out;
}
