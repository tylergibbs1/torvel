import { resolveTravel } from "../paths.ts";
import { travelTicks } from "../ticks.ts";
import { type FamilyFlowObject, must, type NodeCompilers } from "./context.ts";

// Compiles the space family (packages/contracts/src/objects/space.ts) to engine nodes.

export const SPACE_COMPILERS: NodeCompilers<FamilyFlowObject<"space">> = {
  transportLink: (o, cx) => ({
    kind: "transportLink",
    id: o.id,
    next: cx.next(o),
    travel: must(
      travelTicks(must(resolveTravel(o.travel, cx.lengths), `${o.id}.travel.path`)),
      `${o.id}.travel`,
    ),
    capacity: cx.cap(o.capacity),
  }),
  storage: (o, cx) => ({
    kind: "storage",
    id: o.id,
    next: cx.next(o),
    dwell: o.dwell ? cx.dist(o.dwell, `${o.id}.dwell`) : null,
    capacity: cx.cap(o.capacity),
  }),
};
