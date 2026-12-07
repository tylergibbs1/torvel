import type { AreaRuleKind, LevelId } from "@torvel/contracts";
import type { IconName } from "@torvel/ui";
import { create } from "zustand";
import { type Draft, useMovement } from "../../movement/movement-store.ts";

/**
 * Layout's space markup tools. Each has one gesture:
 * - `polyline`: click each corner, double-click or Enter to finish (aisles, walls, belts, track);
 * - `box`: drag a rectangle (areas);
 * - `point`: click once (a lift up to the next level);
 * - `measure`: click two points on the floor plan, then type their real distance.
 */
export const SPACE_TOOLS = [
  "aisle",
  "oneWay",
  "lift",
  "wall",
  "noGo",
  "speedLimit",
  "service",
  "parking",
  "belt",
  "track",
  "zone",
  "scale",
] as const;
export type SpaceTool = (typeof SPACE_TOOLS)[number];

type Gesture = "polyline" | "box" | "point" | "measure";

export const SPACE_TOOL: Readonly<Record<SpaceTool, { gesture: Gesture; icon: IconName }>> = {
  aisle: { gesture: "polyline", icon: "network" },
  oneWay: { gesture: "polyline", icon: "chevrons-right" },
  lift: { gesture: "point", icon: "layers" },
  wall: { gesture: "polyline", icon: "move-wall" },
  noGo: { gesture: "box", icon: "lock" },
  speedLimit: { gesture: "box", icon: "gauge" },
  service: { gesture: "box", icon: "move-service" },
  parking: { gesture: "box", icon: "move-area" },
  belt: { gesture: "polyline", icon: "block-conveyor" },
  zone: { gesture: "box", icon: "shield" },
  track: { gesture: "polyline", icon: "block-rail-yard" },
  scale: { gesture: "measure", icon: "fit" },
};

export function areaRuleOf(tool: SpaceTool): AreaRuleKind | null {
  return tool === "noGo" ||
    tool === "speedLimit" ||
    tool === "service" ||
    tool === "parking" ||
    tool === "zone"
    ? tool
    : null;
}

type Pt = readonly [number, number];

/** Two points measured on a floor plan. */
export type Measured = { readonly from: Pt; readonly to: Pt };

interface SpaceUi {
  readonly tool: SpaceTool | null;
  readonly draft: Draft;
  /** The level Layout shows and draws on; null is the ground floor. */
  readonly level: LevelId | null;
  /** Two points measured on the floor plan, waiting for their real distance. */
  readonly measured: Measured | null;
  setTool(tool: SpaceTool | null): void;
  setDraft(draft: Draft): void;
  setLevel(level: LevelId | null): void;
  setMeasured(measured: Measured | null): void;
}

const NO_DRAFT: Draft = { kind: "none" };

export const useSpace = create<SpaceUi>()((set) => ({
  tool: null,
  draft: NO_DRAFT,
  level: null,
  measured: null,
  setTool: (tool) => {
    // One tool in hand at a time: picking a space tool puts the movement tool down.
    if (tool) useMovement.getState().setTool(null);
    set({ tool, draft: NO_DRAFT, measured: null });
  },
  setDraft: (draft) => set({ draft }),
  setLevel: (level) => set({ level, draft: NO_DRAFT }),
  setMeasured: (measured) => set({ measured }),
}));

// Picking a movement tool puts the space tool down.
useMovement.subscribe((s, prev) => {
  if (s.tool && s.tool !== prev.tool && useSpace.getState().tool)
    useSpace.setState({ tool: null, draft: NO_DRAFT, measured: null });
});
