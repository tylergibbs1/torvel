import { type Interaction, isActive } from "./interaction-state.ts";

/**
 * What the canvas overlays do in each interaction state (adapted from Pascal editor's overlay
 * scope matrix, MIT). During any non-idle interaction the scene stays visible but stops being
 * pickable, and overlays step back by how distracting they are; the active interaction's own
 * affordances (snapping chip, the dragged object's handle) always stay.
 */
export type OverlayVisibility = "shown" | "faded" | "hidden";

export type CanvasCursor = "default" | "pointer" | "grabbing" | "move" | "copy" | "crosshair";

export interface OverlayPolicy {
  /** Machine name callouts in 3D, block and path names on the plan. */
  readonly labels: OverlayVisibility;
  /** The hover name pill at bottom-centre. */
  readonly hoverPill: OverlayVisibility;
  /** Contextual popover and quick actions near the selection. */
  readonly popover: OverlayVisibility;
  /** Move handles on objects other than the one being edited. */
  readonly otherHandles: OverlayVisibility;
  /** The snapping chip: only while moving or placing. */
  readonly snapChip: OverlayVisibility;
  /** Whether a pointer over the scene can hover or pick objects. */
  readonly pickable: boolean;
  /** The dock and other chrome stay clickable unless a drag owns the pointer. */
  readonly chromeInteractive: boolean;
  readonly cursor: CanvasCursor;
}

const IDLE: OverlayPolicy = {
  labels: "shown",
  hoverPill: "hidden",
  popover: "shown",
  otherHandles: "shown",
  snapChip: "hidden",
  pickable: true,
  chromeInteractive: true,
  cursor: "default",
};

export function overlayPolicy(s: Interaction): OverlayPolicy {
  switch (s.kind) {
    case "idle":
      return IDLE;
    case "hovering":
      return { ...IDLE, hoverPill: "shown", cursor: "pointer" };
    case "selecting":
      return { ...IDLE, hoverPill: "hidden", pickable: false, cursor: "pointer" };
    case "camera-drag":
      return {
        ...IDLE,
        labels: "hidden",
        popover: "faded",
        otherHandles: "hidden",
        pickable: false,
        chromeInteractive: false,
        cursor: "grabbing",
      };
    case "box-select":
      return {
        ...IDLE,
        labels: "faded",
        popover: "hidden",
        pickable: false,
        chromeInteractive: false,
        cursor: "crosshair",
      };
    case "moving":
    case "placing":
      return {
        labels: "hidden",
        hoverPill: "hidden",
        popover: "hidden",
        otherHandles: "hidden",
        snapChip: "shown",
        pickable: false,
        chromeInteractive: false,
        cursor: s.kind === "moving" ? "move" : "copy",
      };
    case "drawing-path":
      return {
        ...IDLE,
        labels: "faded",
        popover: "hidden",
        otherHandles: "hidden",
        pickable: true,
        chromeInteractive: false,
        cursor: "crosshair",
      };
  }
}

/** Every non-idle state keeps the scene visible but unpickable, except path drawing. */
export const sceneLocked = (s: Interaction) => isActive(s) && s.kind !== "drawing-path";

/** CSS opacity for a visibility; `hidden` also drops pointer events (see `overlayClass`). */
export const visibilityOpacity = (v: OverlayVisibility) =>
  v === "shown" ? 1 : v === "faded" ? 0.35 : 0;
