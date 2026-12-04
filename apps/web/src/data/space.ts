import {
  GROUND_LEVEL,
  type Level,
  type LevelId,
  type ObjectId,
  type PathId,
  withBoundPaths,
} from "@torvel/contracts";
import { Router, type Spot, spotOf } from "@torvel/model";
import { pathPoints } from "./geometry.ts";
import type { Footprint, ModelDocument } from "./types.ts";

/**
 * The layout markup the engine routes on, from the editor's document: its networks with the
 * floor paths that Move To objects follow drawn in as segments, as saving would write them.
 */
export function routingSpace(doc: ModelDocument) {
  const followed = Object.values(doc.blocks).flatMap((b) => {
    if (b?.kind !== "transportLink" || b.path === null) return [];
    const floor = doc.layout.paths.find((p) => p.id === b.path);
    return floor
      ? [
          {
            id: floor.id as PathId,
            transportLink: b.id as string as ObjectId,
            points: pathPoints(doc.layout, floor),
          },
        ]
      : [];
  });
  return {
    ...doc.space,
    networks: withBoundPaths(doc.space.networks, followed),
  };
}

/** A router over the document's networks, walls and areas. */
export const routerOf = (doc: ModelDocument) => new Router(routingSpace(doc));

/** A footprint as a route end. */
export const footprintSpot = (fp: Footprint): Spot =>
  spotOf({
    x: fp.x,
    y: fp.y,
    rotation: fp.rotation,
    ...(fp.level === undefined ? {} : { level: fp.level as LevelId }),
    size: { width: fp.w, depth: fp.d, height: 1 },
  });

/** Elevation of a level id ("ground" or absent is 0), metres. */
export function elevationOf(levels: readonly Level[], level: string | undefined): number {
  if (level === undefined || level === GROUND_LEVEL) return 0;
  return levels.find((l) => l.id === level)?.elevation ?? 0;
}
