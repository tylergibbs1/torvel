import { isUnitHolder } from "@torvel/contracts";
import { holdersUsedBy, type ModelDocument, type ObjectId, type XY } from "../../data/types.ts";
import { COLUMN_GAP, NODE_W, ROUTER_LABEL_GAP, ROW_STEP } from "./geometry.ts";

/**
 * A layered left-to-right layout for blocks that have no stored position (a project from disk,
 * the sample): columns are the longest path from a source, the main line (each block's first
 * output) holds one row, branches take rows below it, and resource pools sit under the first
 * block that seizes them. Loops are laid out as if their back edge were absent.
 */
export function layeredDiagram(
  doc: Pick<ModelDocument, "order" | "blocks" | "connections">,
): Record<string, XY> {
  const ids = doc.order.filter((id) => doc.blocks[id]);
  const isPool = (id: string) => {
    const b = doc.blocks[id];
    return b !== undefined && isUnitHolder(b);
  };
  const flow = ids.filter((id) => !isPool(id));
  const out = new Map<string, { to: string; primary: boolean }[]>();
  const indegree = new Map<string, number>(flow.map((id) => [id, 0]));
  for (const c of doc.connections) {
    if (!indegree.has(c.from) || !indegree.has(c.to)) continue;
    const list = out.get(c.from) ?? [];
    list.push({ to: c.to, primary: c.fromPort === "out" || c.fromPort === "outT" });
    out.set(c.from, list);
    indegree.set(c.to, (indegree.get(c.to) ?? 0) + 1);
  }
  // Primary ports first, so the depth-first walk and the main line follow them.
  for (const list of out.values()) list.sort((a, b) => Number(b.primary) - Number(a.primary));

  // Depth-first from the sources (then anything unreached) to find the back edges of loops.
  const back = new Set<string>();
  const state = new Map<string, "open" | "done">();
  const roots = [...flow.filter((id) => indegree.get(id) === 0), ...flow];
  const finished: string[] = [];
  for (const root of roots) {
    if (state.has(root)) continue;
    const stack: { id: string; next: number }[] = [{ id: root, next: 0 }];
    state.set(root, "open");
    while (stack.length > 0) {
      const top = stack[stack.length - 1] as { id: string; next: number };
      const edges = out.get(top.id) ?? [];
      const edge = edges[top.next++];
      if (!edge) {
        state.set(top.id, "done");
        finished.push(top.id);
        stack.pop();
        continue;
      }
      const s = state.get(edge.to);
      if (s === "open") back.add(`${top.id}>${edge.to}`);
      else if (s === undefined) {
        state.set(edge.to, "open");
        stack.push({ id: edge.to, next: 0 });
      }
    }
  }
  const forward = (from: string) =>
    (out.get(from) ?? []).filter((e) => !back.has(`${from}>${e.to}`));

  // Columns: longest path over forward edges, in topological (reverse finish) order.
  const topo = [...finished].reverse();
  const column = new Map<string, number>(flow.map((id) => [id, 0]));
  for (const id of topo)
    for (const e of forward(id))
      column.set(e.to, Math.max(column.get(e.to) ?? 0, (column.get(id) ?? 0) + 1));

  // Rows: the main line from the first source holds row 0; the rest take the first free row
  // at or below their predecessor's.
  const row = new Map<string, number>();
  const taken = new Set<string>();
  const claim = (id: string, from: number) => {
    let r = from;
    while (taken.has(`${column.get(id)}:${r}`)) r++;
    row.set(id, r);
    taken.add(`${column.get(id)}:${r}`);
  };
  let cursor: string | undefined = roots[0];
  while (cursor !== undefined && !row.has(cursor)) {
    claim(cursor, 0);
    cursor = forward(cursor)[0]?.to;
  }
  for (const id of topo) {
    if (!row.has(id)) claim(id, 1);
    for (const e of forward(id)) if (!row.has(e.to)) claim(e.to, row.get(id) ?? 0);
  }

  // Pools and fleets: under the first block that uses them, below everything in that column.
  for (const id of ids.filter(isPool)) {
    const user = flow.find((f) => {
      const b = doc.blocks[f];
      return b !== undefined && holdersUsedBy(b).includes(id as ObjectId);
    });
    column.set(id, user === undefined ? 0 : (column.get(user) ?? 0));
    const below = Math.max(
      0,
      ...flow.filter((f) => column.get(f) === column.get(id)).map((f) => (row.get(f) ?? 0) + 1),
    );
    claim(id, below);
  }

  // Column x: cards plus a narrow gap, widened after a router so its branch labels fit.
  const last = Math.max(0, ...column.values());
  const columnX = [0];
  for (let c = 1; c <= last; c++) {
    const router = flow.some((id) => column.get(id) === c - 1 && doc.blocks[id]?.kind === "router");
    columnX.push((columnX[c - 1] ?? 0) + NODE_W + (router ? ROUTER_LABEL_GAP : COLUMN_GAP));
  }
  const at: Record<string, XY> = {};
  for (const id of ids)
    at[id] = {
      x: columnX[column.get(id) ?? 0] ?? 0,
      y: FIRST_ROW_Y + (row.get(id) ?? 0) * ROW_STEP,
    };
  return at;
}

const FIRST_ROW_Y = 120;
