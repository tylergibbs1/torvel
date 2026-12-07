import { METRES_PER_LENGTH_UNIT } from "@torvel/contracts";
import type { BlockOfKind, ModelDocument } from "./types.ts";

export type RailYardBlock = BlockOfKind<"railYard">;
type Track = RailYardBlock["tracks"][number];

/** The model's rail yards, in document order. */
export function railYards(doc: ModelDocument): readonly RailYardBlock[] {
  return doc.order.flatMap((id) => {
    const b = doc.blocks[id];
    return b?.kind === "railYard" ? [b] : [];
  });
}

/** A track's running length in metres: the length it states, or the straight line it draws. */
export function trackLength(yard: RailYardBlock, track: Track): number {
  if (track.length) return track.length.value * METRES_PER_LENGTH_UNIT[track.length.unit];
  const a = yard.nodes.find((n) => n.id === track.from);
  const b = yard.nodes.find((n) => n.id === track.to);
  return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
}
