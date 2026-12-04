import {
  GROUND_LEVEL,
  type Network,
  type Point,
  type Segment,
  type SpaceMarkup,
  segmentCorners,
} from "@torvel/contracts";
import { intersects } from "./geometry.ts";

/** The id of the first wall on the segment's level that one of its pieces crosses, else null. */
export function intersectsWall(
  markup: Pick<SpaceMarkup, "walls">,
  network: Network,
  segment: Segment,
): string | null {
  if (segment.kind === "lift") return null;
  const corners = segmentCorners(network, segment) ?? [];
  const level = network.nodes.find((n) => n.id === segment.from)?.level ?? GROUND_LEVEL;
  for (const w of markup.walls) {
    if ((w.level ?? GROUND_LEVEL) !== level) continue;
    for (let i = 1; i < corners.length; i++)
      for (let j = 1; j < w.points.length; j++)
        if (
          intersects(
            corners[i - 1] as Point,
            corners[i] as Point,
            w.points[j - 1] as Point,
            w.points[j] as Point,
          )
        )
          return w.id;
  }
  return null;
}
