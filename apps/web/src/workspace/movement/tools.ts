import type { IconName } from "@torvel/ui";
import type { AreaKind } from "./edit.ts";

/**
 * Layout's drawing tools for people and vehicles. Each tool has one gesture:
 * - `polyline`: click each corner, double-click or Enter to finish (walls, roads);
 * - `box`: drag a rectangle (areas, where walkers appear);
 * - `segment`: drag a line (counters);
 * - `road`: click a road (a signal at its junction, vehicles entering it).
 */
export const DRAW_TOOLS = [
  "wall",
  "goal",
  "wait",
  "service",
  "exit",
  "walkers",
  "counter",
  "road",
  "signal",
  "vehicles",
] as const;
export type DrawTool = (typeof DRAW_TOOLS)[number];

export type Gesture = "polyline" | "box" | "segment" | "road";

export const TOOL: Readonly<Record<DrawTool, { gesture: Gesture; icon: IconName }>> = {
  wall: { gesture: "polyline", icon: "move-wall" },
  goal: { gesture: "box", icon: "move-area" },
  wait: { gesture: "box", icon: "move-wait" },
  service: { gesture: "box", icon: "move-service" },
  exit: { gesture: "box", icon: "move-exit" },
  walkers: { gesture: "box", icon: "move-walkers" },
  counter: { gesture: "segment", icon: "move-counter" },
  road: { gesture: "polyline", icon: "move-road" },
  signal: { gesture: "road", icon: "move-signal" },
  vehicles: { gesture: "road", icon: "move-vehicles" },
};

/** The area kind a box tool draws, or null for walkers. */
export function areaKindOf(tool: DrawTool): AreaKind | null {
  return tool === "goal" || tool === "wait" || tool === "service" || tool === "exit" ? tool : null;
}
