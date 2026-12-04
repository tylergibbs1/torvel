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
 * Routes between placed objects. Along the networks when they join the two objects;
 * otherwise, on one floor, the shortest free-space walk around walls and no-go areas.
 * Objects on different levels that no network joins have no route.
 */
export class Router {
  readonly graph: RoutingGraph;
  private readonly floors = new Map<string, FreeSpace>();

  private readonly markup: SpaceInput;

  constructor(markup: SpaceInput) {
    this.markup = markup;
    this.graph = new RoutingGraph(markup);
  }

  /** The shortest route along the networks, or null when they do not join a and b. */
  network(a: Spot, b: Spot): Route | null {
    return shortestRoute(this.graph, a, b);
  }

  route(a: Spot, b: Spot): Route | null {
    const along = this.network(a, b);
    if (along) return along;
    if (a.level !== b.level) return null;
    let floor = this.floors.get(a.level);
    if (!floor) {
      floor = new FreeSpace(this.markup, a.level);
      this.floors.set(a.level, floor);
    }
    return floor.route(a, b);
  }
}
