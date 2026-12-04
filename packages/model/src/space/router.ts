import { GROUND_LEVEL, type Placement, type SpaceMarkup } from "@torvel/contracts";
import { floorBox } from "./floor.ts";
import { FreeSpace } from "./free.ts";
import { RoutingGraph, type Spot } from "./graph.ts";
import { type Route, shortestRoute } from "./route.ts";

/** A placed object as a `Spot`. */
export const spotOf = (p: Placement): Spot => ({
  x: p.x,
  y: p.y,
  level: p.level ?? GROUND_LEVEL,
  box: floorBox(p),
});

export type SpaceInput = Pick<SpaceMarkup, "levels" | "networks" | "walls" | "areas">;

/**
 * How a mover picks its way between two placed objects:
 * - `walker`: along the networks when they join the two, otherwise, on one floor, the shortest
 *   free-space walk around walls and no-go areas (walking units).
 * - `networks`: along the networks only (Move To paths, network-guided fleets).
 * - `floor`: free space on one floor only, networks ignored (free-space fleets).
 */
export type Mover = "walker" | "networks" | "floor";

/**
 * Routes between placed objects, the one way every caller finds them: the engine's timings and
 * the GUI's pictures ask the same question (`way`) and so get the same answer. Null: no route.
 */
export class Router {
  readonly graph: RoutingGraph;
  private readonly floors = new Map<string, FreeSpace>();

  private readonly markup: SpaceInput;

  constructor(markup: SpaceInput) {
    this.markup = markup;
    this.graph = new RoutingGraph(markup);
  }

  way(mover: Mover, a: Spot, b: Spot): Route | null {
    if (mover === "networks") return shortestRoute(this.graph, a, b);
    if (mover === "walker") {
      const along = shortestRoute(this.graph, a, b);
      if (along) return along;
    }
    return this.floor(a, b);
  }

  private floor(a: Spot, b: Spot): Route | null {
    if (a.level !== b.level) return null;
    let floor = this.floors.get(a.level);
    if (!floor) {
      floor = new FreeSpace(this.markup, a.level);
      this.floors.set(a.level, floor);
    }
    return floor.route(a, b);
  }
}
