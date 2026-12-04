import type { Interaction } from "./interaction-state.ts";
import type { InteractionCanvas } from "./spatial-store.ts";

/**
 * Hint lines. Key names are placeholders (`{cancel}`, `{bypass}`, `{cycle}`) filled from
 * gesture-keys.ts, never literal: canvas-hints.test.ts rejects a literal key name.
 */
export type HintId =
  | "hint.move"
  | "hint.placing"
  | "hint.boxSelect"
  | "hint.connecting"
  | "hint.drawingPath"
  | "hint.resize"
  | "hint.rotate";

/**
 * The one-line hint for what the pointer is doing right now (Excalidraw's hint line), derived
 * from the interaction state alone so it can never disagree with what the canvas does. Null
 * when there is nothing to say: idle, hovering, or a plain camera drag.
 */
export function toolHint(_canvas: InteractionCanvas, s: Interaction): HintId | null {
  switch (s.kind) {
    case "idle":
    case "hovering":
    case "selecting":
    case "camera-drag":
      return null;
    case "moving":
      return "hint.move";
    case "placing":
      return "hint.placing";
    case "box-select":
      return "hint.boxSelect";
    case "connecting":
      return "hint.connecting";
    case "drawing-path":
      return "hint.drawingPath";
    case "transforming":
      return s.mode === "resize" ? "hint.resize" : "hint.rotate";
  }
}
