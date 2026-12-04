import { type RailYardBlock, railYards } from "../../data/rail.ts";
import type { ModelDocument } from "../../data/types.ts";
import { addBlock } from "../../state/document-ops.ts";
import { type Pt, type RailRef, railRefId } from "./geometry.ts";

/**
 * Drawing track on Layout: each clicked corner is a node (or the existing node it lands on) and
 * each leg between corners a track of one yard. A node that comes to join three tracks gets a
 * switch; one would join four is refused. Track drawn away from every yard starts a new one.
 * One drawn line is one undo step.
 */

export type TrackProblem = "tooShort" | "tooManyTracks";

export type TrackDraw =
  | { readonly ok: true; readonly doc: ModelDocument; readonly select: string }
  | { readonly ok: false; readonly problem: TrackProblem };

type RailNode = RailYardBlock["nodes"][number];
type RailSwitch = RailYardBlock["switches"][number];

const nodeNear = (yard: RailYardBlock, p: Pt, slop: number): RailNode | undefined => {
  let best: RailNode | undefined;
  let bestD = slop;
  for (const n of yard.nodes) {
    const d = Math.hypot(n.x - p[0], n.y - p[1]);
    if (d <= bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
};

/** The first of `prefix1`, `prefix2`, ... not in `taken`. */
function freshId(prefix: string, taken: Set<string>): string {
  for (let i = 1; ; i++) {
    const id = `${prefix}${i}`;
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * A switch for a node where three tracks meet: the toe is the track pointing furthest from the
 * other two, the normal route the branch running straightest on from it.
 */
function switchAt(yard: RailYardBlock, node: RailNode): RailSwitch | null {
  const tracks = yard.tracks.filter((t) => t.from === node.id || t.to === node.id);
  const dirs = tracks.map((t) => {
    const other = yard.nodes.find((n) => n.id === (t.from === node.id ? t.to : t.from));
    return { id: t.id, a: other ? Math.atan2(other.y - node.y, other.x - node.x) : 0 };
  });
  if (dirs.length !== 3) return null;
  const apart = (x: number, y: number) => {
    const d = Math.abs(x - y) % (2 * Math.PI);
    return d > Math.PI ? 2 * Math.PI - d : d;
  };
  const spread = (i: number) =>
    Math.min(...dirs.filter((_, j) => j !== i).map((d) => apart(d.a, dirs[i]?.a ?? 0)));
  const toe = [0, 1, 2].reduce((best, i) => (spread(i) > spread(best) ? i : best), 0);
  const [b1, b2] = [0, 1, 2].filter((i) => i !== toe).map((i) => dirs[i] as (typeof dirs)[number]);
  const toeDir = dirs[toe] as (typeof dirs)[number];
  if (!b1 || !b2) return null;
  const [normal, reverse] = apart(b1.a, toeDir.a) >= apart(b2.a, toeDir.a) ? [b1, b2] : [b2, b1];
  return {
    node: node.id,
    toe: toeDir.id,
    normal: normal.id,
    reverse: reverse.id,
    throwTime: { value: 5, unit: "s" },
    position: "normal",
  };
}

/** Lays track through `points` (plan metres); corners within `slop` of a node join it. */
export function drawTrack(doc: ModelDocument, points: readonly Pt[], slop: number): TrackDraw {
  const yards = railYards(doc);
  // The yard whose node a corner lands on takes the track; else the first yard; else a new one.
  let yard = yards.find((y) => points.some((p) => nodeNear(y, p, slop))) ?? yards[0];
  let next = doc;
  if (!yard) {
    const first = points[0];
    if (!first) return { ok: false, problem: "tooShort" };
    const added = addBlock(doc, "railYard", { x: first[0], y: first[1] });
    const made = added.doc.blocks[added.id];
    if (made?.kind !== "railYard") return { ok: false, problem: "tooShort" };
    next = added.doc;
    yard = { ...made, nodes: [], tracks: [], switches: [] };
  }
  const nodeIds = new Set(yard.nodes.map((n) => n.id));
  const trackIds = new Set(yard.tracks.map((t) => t.id));
  const nodes = [...yard.nodes];
  const corners = points.map((p) => {
    const at = nodeNear({ ...yard, nodes }, p, slop);
    if (at) return at.id;
    const n = { id: freshId("node", nodeIds), x: round(p[0]), y: round(p[1]) };
    nodes.push(n);
    return n.id;
  });
  const tracks = [...yard.tracks];
  let last: string | null = null;
  for (let i = 1; i < corners.length; i++) {
    const [from, to] = [corners[i - 1] as string, corners[i] as string];
    const joined = tracks.some(
      (t) => (t.from === from && t.to === to) || (t.from === to && t.to === from),
    );
    if (from === to || joined) continue;
    last = freshId("track", trackIds);
    tracks.push({ id: last, from, to });
  }
  if (last === null) return { ok: false, problem: "tooShort" };
  const laid: RailYardBlock = { ...yard, nodes, tracks };
  const switches = [...yard.switches];
  for (const node of nodes) {
    const joins = tracks.filter((t) => t.from === node.id || t.to === node.id).length;
    if (joins > 3) return { ok: false, problem: "tooManyTracks" };
    if (joins === 3 && !switches.some((s) => s.node === node.id)) {
      const s = switchAt(laid, node);
      if (s) switches.push(s);
    }
  }
  const done: RailYardBlock = { ...laid, switches };
  const ref: RailRef = { yard: done.id, kind: "track", id: last };
  return {
    ok: true,
    doc: { ...next, blocks: { ...next.blocks, [done.id]: done } },
    select: railRefId(ref),
  };
}
