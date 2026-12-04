import type { XY } from "../../data/types.ts";
import type { InteractionEvent } from "../canvas/interaction-state.ts";

/**
 * React Flow's callbacks as canvas interaction events, so the flowchart runs on the same state
 * machine and overlay policy as Layout and 3D. React Flow fires `onNodeDragStart` only once the
 * pointer has passed its own drag threshold, so a drag start is a press and a drag at once.
 */
export const flowEvents = {
  nodeEnter: (id: string): readonly InteractionEvent[] => [{ type: "hover", id }],
  nodeLeave: (): readonly InteractionEvent[] => [{ type: "hover", id: null }],
  nodeDragStart: (id: string, ids: readonly string[], at: XY): readonly InteractionEvent[] => [
    { type: "press-object", id, at },
    { type: "drag", at, ids },
  ],
  nodeDragStop: (): readonly InteractionEvent[] => [{ type: "release" }],
  selectionStart: (at: XY): readonly InteractionEvent[] => [{ type: "press-empty", at }],
  selectionEnd: (): readonly InteractionEvent[] => [{ type: "release" }],
  connectStart: (from: string): readonly InteractionEvent[] => [{ type: "connect-start", from }],
  connectEnd: (): readonly InteractionEvent[] => [{ type: "connect-end" }],
  paneMoveStart: (): readonly InteractionEvent[] => [{ type: "camera-start" }],
  paneMoveEnd: (): readonly InteractionEvent[] => [{ type: "camera-end" }],
} as const;
