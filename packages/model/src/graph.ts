import { isFluidOnlyObject, isUnitHolder, type Model, type ModelObject } from "@torvel/contracts";

/**
 * Flow topology of a model: objects entities pass through (everything but unit holders and
 * objects that carry only fluid; fluid connections are in `packages/model/src/fluid.ts`).
 */
export interface FlowGraph {
  readonly nodes: ReadonlyMap<string, ModelObject>;
  readonly outputs: ReadonlyMap<string, readonly string[]>;
  readonly inputs: ReadonlyMap<string, readonly string[]>;
}

export function flowGraph(model: Model): FlowGraph {
  const nodes = new Map<string, ModelObject>();
  for (const o of model.objects) if (!isUnitHolder(o) && !isFluidOnlyObject(o)) nodes.set(o.id, o);
  const outputs = new Map<string, string[]>([...nodes.keys()].map((k) => [k, []]));
  const inputs = new Map<string, string[]>([...nodes.keys()].map((k) => [k, []]));
  for (const c of model.connections) {
    if (!nodes.has(c.from) || !nodes.has(c.to)) continue;
    outputs.get(c.from)?.push(c.to);
    inputs.get(c.to)?.push(c.from);
  }
  return { nodes, outputs, inputs };
}

export function reachableFrom(graph: FlowGraph, starts: readonly string[]): Set<string> {
  const seen = new Set<string>(starts);
  const stack = [...starts];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    for (const next of graph.outputs.get(id) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}

/** Strongly connected components with more than one node (Tarjan). */
export function cycles(graph: FlowGraph): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  const visit = (v: string): void => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.outputs.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v) ?? 0, idx.get(w) ?? 0));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      for (let w = stack.pop(); w !== undefined; w = stack.pop()) {
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length > 1) out.push(comp.reverse());
    }
  };
  for (const v of graph.nodes.keys()) if (!idx.has(v)) visit(v);
  return out;
}
