import { PanOnScrollMode, type ReactFlowProps } from "@xyflow/react";

/**
 * One wheel mapping for the 2D canvases: two fingers (or a plain wheel) pan, a pinch (a wheel
 * with ctrlKey) or ⌘/Ctrl + wheel zooms at the pointer. AnyLogic scrolls on the wheel and zooms
 * on Ctrl+wheel; design tools do the same on a trackpad.
 */
export type WheelIntent =
  | { readonly kind: "pan"; readonly dx: number; readonly dy: number }
  | { readonly kind: "zoom"; readonly factor: number };

type WheelLike = Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "metaKey">;

/** Pixels per line for line-mode wheels. */
const LINE_PX = 16;
/** Zoom per pixel of wheel delta: a pinch is many small deltas, a notch one large one. */
const ZOOM_PER_PX = 0.01;

export function wheelIntent(e: WheelLike): WheelIntent {
  const unit = e.deltaMode === 1 ? LINE_PX : 1;
  const dx = e.deltaX * unit;
  const dy = e.deltaY * unit;
  if (e.ctrlKey || e.metaKey) return { kind: "zoom", factor: Math.exp(-dy * ZOOM_PER_PX) };
  return { kind: "pan", dx: -dx || 0, dy: -dy || 0 };
}

/** The same mapping as React Flow props, for the flowchart. */
export const FLOW_WHEEL: Readonly<
  Pick<
    ReactFlowProps,
    | "panOnScroll"
    | "panOnScrollMode"
    | "panOnScrollSpeed"
    | "zoomOnScroll"
    | "zoomOnPinch"
    | "zoomActivationKeyCode"
  >
> = {
  panOnScroll: true,
  panOnScrollMode: PanOnScrollMode.Free,
  panOnScrollSpeed: 1,
  zoomOnScroll: false,
  zoomOnPinch: true,
  zoomActivationKeyCode: ["Meta", "Control"],
};
