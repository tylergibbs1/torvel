/**
 * Label placement for the floor plan, in screen pixels. Labels sit outside the object they name
 * (above it by preference), never on top of another footprint or another label. When every spot
 * next to the object is taken, the label moves further out and gets a leader line back to it.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelRequest {
  id: string;
  text: string;
  /** Screen box of the object being named (a footprint, or a short span of a path). */
  anchor: Box;
  /** Shown only where it fits without covering anything; otherwise left out (label policy). */
  optional?: boolean;
}

export interface PlacedLabel {
  id: string;
  text: string;
  /** Screen box of the label text (its centre is where the text is drawn). */
  box: Box;
  /** Present when the label had to move away from its object. */
  leader?: Leader;
}

/** Layout floor: 11px text, drawn with a halo. */
export const LABEL_FONT = 11;
const LINE = 14;
const GAP = 3;
/** How many label rows to step out (above, then below) before giving up on avoiding overlaps. */
const MAX_STEPS = 6;

/** Advance width estimate: wide enough for Inter and JetBrains Mono at 11px. */
export const estimateWidth = (text: string, fontSize = LABEL_FONT) =>
  Math.ceil(text.length * fontSize * 0.6) + 2;

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function candidates(
  anchor: Box,
  w: number,
  view: { readonly w: number },
): { box: Box; leader: boolean }[] {
  const cx = anchor.x + anchor.w / 2;
  const cy = anchor.y + anchor.h / 2;
  // Centred on the object, slid along the row to stay inside the canvas near its edges.
  const centred = (y: number): Box => ({
    x: Math.min(Math.max(0, cx - w / 2), Math.max(0, view.w - w)),
    y,
    w,
    h: LINE,
  });
  const above = (step: number) => centred(anchor.y - GAP - LINE - step * (LINE + GAP));
  const below = (step: number) => centred(anchor.y + anchor.h + GAP + step * (LINE + GAP));
  const out: { box: Box; leader: boolean }[] = [
    { box: above(0), leader: false },
    { box: below(0), leader: false },
    { box: { x: anchor.x + anchor.w + GAP * 2, y: cy - LINE / 2, w, h: LINE }, leader: false },
    { box: { x: anchor.x - GAP * 2 - w, y: cy - LINE / 2, w, h: LINE }, leader: false },
  ];
  for (let step = 1; step <= MAX_STEPS; step++) {
    out.push({ box: above(step), leader: true }, { box: below(step), leader: true });
  }
  return out;
}

interface Leader {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function leaderFor(anchor: Box, box: Box): Leader {
  const x = anchor.x + anchor.w / 2;
  // A label slid along its row (at a canvas edge) is still reached under its text.
  const x2 = Math.min(Math.max(x, box.x + 4), box.x + box.w - 4);
  return box.y + box.h <= anchor.y
    ? { x1: x, y1: anchor.y, x2, y2: box.y + box.h }
    : { x1: x, y1: anchor.y + anchor.h, x2, y2: box.y };
}

/** A box no label may cover, such as a footprint. A label may still touch the object it names. */
export interface Obstacle {
  id: string;
  box: Box;
}

const inView = (b: Box, view: { w: number; h: number }) =>
  b.x >= 0 && b.y >= 0 && b.x + b.w <= view.w && b.y + b.h <= view.h;

/**
 * Places labels in request order (earlier requests get the better spots); an optional label with
 * no free spot is left out. A spot is free when it is inside `view` (the canvas, screen pixels)
 * and covers no obstacle or taken label. `fixed` are labels already drawn elsewhere (such as
 * area names) that later labels must avoid.
 */
export function placeLabels(
  requests: readonly LabelRequest[],
  obstacles: readonly Obstacle[],
  view: { readonly w: number; readonly h: number },
  fixed: readonly Box[] = [],
  measure: (text: string) => number = estimateWidth,
): PlacedLabel[] {
  const taken: Box[] = [...fixed];
  return requests.flatMap((r): PlacedLabel[] => {
    const w = measure(r.text);
    const options = candidates(r.anchor, w, view);
    const free = options.find(
      (o) =>
        inView(o.box, view) &&
        !obstacles.some((b) => b.id !== r.id && overlaps(o.box, b.box)) &&
        !taken.some((b) => overlaps(o.box, b)),
    );
    if (!free && r.optional) return [];
    // Nothing is free (a crowded floor): fall back to the first spot that avoids other labels,
    // and failing that to directly above, so the object is still named.
    const chosen =
      free ?? options.find((o) => !taken.some((b) => overlaps(o.box, b))) ?? options[0];
    if (!chosen) throw new Error("candidates() always returns options");
    taken.push(chosen.box);
    return [
      {
        id: r.id,
        text: r.text,
        box: chosen.box,
        ...(chosen.leader ? { leader: leaderFor(r.anchor, chosen.box) } : {}),
      },
    ];
  });
}
