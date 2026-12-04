import { Belt, type LevelId, type SpaceMarkup } from "@torvel/contracts";
import { beltPolyline } from "../../../data/belt-geometry.ts";
import { type Divert, type ModelDocument, type ObjectId, objectId } from "../../../data/types.ts";
import { addBlock } from "../../../state/document-ops.ts";

/**
 * Drawing a belt on Layout: the clicked corners become straights joined by curves, and a belt
 * started on another belt's end or finished on another belt's start is connected to it (a spur
 * leaves an end, a merge joins a start). One drawn belt is one conveyor and one undo step.
 */

type Pt = readonly [number, number];

/** Radius a corner turns on, metres, when both straights beside it are long enough. */
const CORNER_RADIUS = 1;
/** Shortest straight or curve kept, metres; shorter ones are dropped. */
const MIN_PIECE = 1e-3;
const DEG = 180 / Math.PI;

const round = (v: number, step: number) => Math.round(v / step) * step;

/** Where a belt starts or ends, the way a new belt can join it. */
export interface BeltEnd {
  readonly id: ObjectId;
  readonly end: "start" | "end";
  readonly at: Pt;
}

/** The starts and ends of the belts drawn on `level`. */
export function beltEnds(space: SpaceMarkup, level: LevelId | null): BeltEnd[] {
  return space.belts
    .filter((b) => (b.level ?? null) === level)
    .flatMap((b): BeltEnd[] => {
      const line = beltPolyline(b);
      const last = line[line.length - 1] ?? b.start;
      const id = objectId(b.id);
      return [
        { id, end: "start", at: [b.start.x, b.start.y] },
        { id, end: "end", at: [last.x, last.y] },
      ];
    });
}

/** The belt end within `slop` metres of `p`, nearest first. */
export function snapToBeltEnd(
  space: SpaceMarkup,
  level: LevelId | null,
  p: Pt,
  slop: number,
): BeltEnd | null {
  let best: BeltEnd | null = null;
  let bestD = slop;
  for (const e of beltEnds(space, level)) {
    const d = Math.hypot(e.at[0] - p[0], e.at[1] - p[1]);
    if (d <= bestD) {
      best = e;
      bestD = d;
    }
  }
  return best;
}

const endAt = (ends: readonly BeltEnd[], p: Pt, which: BeltEnd["end"]) =>
  ends.find((e) => e.end === which && Math.hypot(e.at[0] - p[0], e.at[1] - p[1]) < 1e-6);

/**
 * A belt's start, heading and pieces through `points`: straight between corners, each corner
 * turned on a curve of `CORNER_RADIUS` (smaller where a straight beside it is short).
 * Null when the points do not run anywhere.
 */
export function beltThrough(
  points: readonly Pt[],
): Pick<Belt, "start" | "heading" | "pieces"> | null {
  const pts = points.filter(
    (p, i) =>
      i === 0 ||
      Math.hypot(p[0] - (points[i - 1] as Pt)[0], p[1] - (points[i - 1] as Pt)[1]) > MIN_PIECE,
  );
  if (pts.length < 2) return null;
  const legs = pts.slice(1).map((p, i) => {
    const a = pts[i] as Pt;
    return {
      length: Math.hypot(p[0] - a[0], p[1] - a[1]),
      heading: Math.atan2(p[1] - a[1], p[0] - a[0]),
    };
  });
  // Each corner's turn (radians, positive toward increasing heading) and the straight it takes
  // from each leg beside it.
  const turns = legs.slice(1).map((leg, i) => {
    const prev = legs[i] as (typeof legs)[number];
    let turn = leg.heading - prev.heading;
    while (turn > Math.PI) turn -= 2 * Math.PI;
    while (turn < -Math.PI) turn += 2 * Math.PI;
    return turn;
  });
  const tangents = turns.map((turn, i) => {
    const half = Math.tan(Math.abs(turn) / 2);
    if (half < 1e-9) return { turn: 0, radius: 0, cut: 0 };
    // Half of each neighbouring leg at most, so two corners never overlap.
    const room =
      Math.min(
        (legs[i] as (typeof legs)[number]).length,
        (legs[i + 1] as (typeof legs)[number]).length,
      ) / 2;
    const radius = Math.min(CORNER_RADIUS, room / half);
    return { turn, radius, cut: radius * half };
  });
  const pieces: Belt["pieces"] = [];
  legs.forEach((leg, i) => {
    const before = i > 0 ? (tangents[i - 1]?.cut ?? 0) : 0;
    const after = tangents[i]?.cut ?? 0;
    const straight = round(leg.length - before - after, MIN_PIECE);
    if (straight >= MIN_PIECE) pieces.push({ kind: "straight", length: straight });
    const corner = tangents[i];
    if (corner && corner.turn !== 0 && corner.radius >= MIN_PIECE)
      pieces.push({
        kind: "curve",
        radius: round(corner.radius, MIN_PIECE),
        angle: round(corner.turn * DEG, MIN_PIECE),
      });
  });
  if (pieces.length === 0) return null;
  const first = pts[0] as Pt;
  return {
    start: { x: round(first[0], MIN_PIECE), y: round(first[1], MIN_PIECE) },
    heading: round((legs[0] as (typeof legs)[number]).heading * DEG, MIN_PIECE),
    pieces,
  };
}

export type BeltDraw =
  | { readonly ok: true; readonly doc: ModelDocument; readonly id: ObjectId }
  | { readonly ok: false; readonly problem: "tooShort" };

/** The output ids a conveyor sends to, in connection order. */
const outputsOf = (doc: ModelDocument, id: string) =>
  doc.connections.filter((c) => c.from === id).map((c) => c.to);

/**
 * A conveyor drawn through `points` on `level`, its length as drawn. Started on a belt's end it
 * takes that belt's items (that belt diverts round-robin when this is its second output);
 * finished on a belt's start it feeds that belt (which merges first come, first in).
 */
export function drawBelt(
  doc: ModelDocument,
  level: LevelId | null,
  points: readonly Pt[],
): BeltDraw {
  const shape = beltThrough(points);
  const first = points[0];
  const last = points[points.length - 1];
  if (!shape || !first || !last) return { ok: false, problem: "tooShort" };
  const ends = beltEnds(doc.space, level);
  const from = endAt(ends, first, "end");
  const into = endAt(ends, last, "start");
  const diagramAt = {
    x: Math.max(0, ...Object.values(doc.diagram).map((p) => p.x)) + 224,
    y: Math.min(...Object.values(doc.diagram).map((p) => p.y), 160),
  };
  const added = addBlock(doc, "conveyor", diagramAt);
  const id = added.id;
  const { [id]: _footprint, ...footprints } = added.doc.layout.footprints;
  const conveyor = added.doc.blocks[id];
  if (conveyor?.kind !== "conveyor") return { ok: false, problem: "tooShort" };
  const belt = Belt.parse({ id, ...(level === null ? {} : { level }), ...shape });
  let next: ModelDocument = {
    ...added.doc,
    blocks: { ...added.doc.blocks, [id]: { ...conveyor, length: "drawn" } },
    layout: { ...added.doc.layout, footprints },
    space: { ...added.doc.space, belts: [...added.doc.space.belts, belt] },
  };
  if (from) next = feed(next, from.id, id);
  if (into && into.id !== from?.id) next = feed(next, id, into.id);
  return { ok: true, doc: next, id };
}

/** Connects `from` to `to`; a belt with a second output starts diverting round-robin. */
function feed(doc: ModelDocument, from: ObjectId, to: ObjectId): ModelDocument {
  const connectionId = `c_${from}_out_${to}`;
  if (doc.connections.some((c) => c.id === connectionId)) return doc;
  const connections = [
    ...doc.connections,
    { id: connectionId, from, fromPort: "out" as const, to },
  ];
  const source = doc.blocks[from];
  const outputs = [...outputsOf(doc, from), to];
  if (source?.kind !== "conveyor" || outputs.length < 2) return { ...doc, connections };
  const divert: Divert =
    source.divert === null
      ? { kind: "roundRobin", to: outputs }
      : source.divert.kind === "roundRobin"
        ? { ...source.divert, to: [...source.divert.to, to] }
        : source.divert;
  return {
    ...doc,
    connections,
    blocks: { ...doc.blocks, [from]: { ...source, divert } },
  };
}
