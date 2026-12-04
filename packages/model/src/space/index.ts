// Space: routing on the layout's networks, around walls, and across levels.
export { type FloorBox, floorBox } from "./floor.ts";
export { FreeSpace } from "./free.ts";
export type { EdgeSpeed, Piece, Spot } from "./graph.ts";
export type { Route, RoutePoint } from "./route.ts";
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
