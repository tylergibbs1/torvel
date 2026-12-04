// Space: routing on the layout's networks, around walls, and across levels.
export { type FloorBox, floorBox, inBox } from "./floor.ts";
export { CLEARANCE_M, FreeSpace } from "./free.ts";
export { type EdgeSpeed, type Piece, RoutingGraph, type Spot, segmentPieces } from "./graph.ts";
export { cappedSeconds, type Route, type RoutePoint, shortestRoute } from "./route.ts";
export { Router, type SpaceInput, spotOf } from "./router.ts";
export {
  type ResolvedTravel,
  resolvePaths,
  resolveTravel,
  resolveTravels,
  type TravelOutcome,
  type TravelProblem,
  type Travels,
} from "./travel.ts";
export { takersOf, type WalkDistances, type Walks, walkDistances } from "./walks.ts";
export { intersectsWall } from "./walls.ts";
