import type { BlockKind, XY } from "../../data/types.ts";

/**
 * What the pointer is doing on one canvas (Process, Layout or 3D). Exactly one of these at a time; the
 * overlay policy (labels, popovers, pickability, cursor) is derived from it, never from loose
 * booleans. Each canvas owns one value (see `createInteractionStore`).
 */
export type Interaction =
  | { readonly kind: "idle" }
  | { readonly kind: "hovering"; readonly id: string }
  /** Pointer is down on an object and has not yet moved past the drag threshold. */
  | { readonly kind: "selecting"; readonly id: string; readonly at: XY }
  | { readonly kind: "box-select"; readonly from: XY; readonly to: XY }
  | { readonly kind: "moving"; readonly ids: readonly string[] }
  | { readonly kind: "placing"; readonly block: BlockKind }
  | { readonly kind: "drawing-path"; readonly from: string }
  /** Dragging a connector out of a block's output port (Process). */
  | { readonly kind: "connecting"; readonly from: string }
  /** Resizing or rotating one footprint by its handles (Layout). */
  | { readonly kind: "transforming"; readonly id: string; readonly mode: TransformMode }
  | { readonly kind: "camera-drag" };

export type TransformMode = "resize" | "rotate";

export type InteractionKind = Interaction["kind"];

export type InteractionEvent =
  | { readonly type: "hover"; readonly id: string | null }
  | { readonly type: "press-object"; readonly id: string; readonly at: XY }
  | { readonly type: "press-empty"; readonly at: XY }
  | { readonly type: "drag"; readonly at: XY; readonly ids: readonly string[] }
  | { readonly type: "release" }
  | { readonly type: "camera-start" }
  | { readonly type: "camera-end" }
  | { readonly type: "place-start"; readonly block: BlockKind }
  | { readonly type: "place-end" }
  | { readonly type: "connect-start"; readonly from: string }
  | { readonly type: "connect-end" }
  | { readonly type: "transform-start"; readonly id: string; readonly mode: TransformMode }
  | { readonly type: "cancel" };

export const IDLE: Interaction = { kind: "idle" };

/** Screen pixels the pointer must travel before a press becomes a move. */
export const DRAG_THRESHOLD_PX = 4;

/**
 * The single transition function for canvas interactions. Events that do not apply in the
 * current state return it unchanged (same object), so subscribers can skip work by identity.
 */
export function nextInteraction(state: Interaction, event: InteractionEvent): Interaction {
  switch (event.type) {
    case "hover":
      if (state.kind !== "idle" && state.kind !== "hovering") return state;
      if (event.id === null) return state.kind === "idle" ? state : IDLE;
      return state.kind === "hovering" && state.id === event.id
        ? state
        : { kind: "hovering", id: event.id };
    case "press-object":
      if (state.kind !== "idle" && state.kind !== "hovering") return state;
      return { kind: "selecting", id: event.id, at: event.at };
    case "press-empty":
      if (state.kind !== "idle" && state.kind !== "hovering") return state;
      return { kind: "box-select", from: event.at, to: event.at };
    case "drag":
      if (state.kind === "selecting") return { kind: "moving", ids: event.ids };
      if (state.kind === "box-select") return { ...state, to: event.at };
      return state;
    case "release":
      return state.kind === "selecting" ||
        state.kind === "moving" ||
        state.kind === "box-select" ||
        state.kind === "drawing-path" ||
        state.kind === "transforming"
        ? IDLE
        : state;
    case "camera-start":
      // A camera drag never interrupts an edit in progress.
      return state.kind === "idle" || state.kind === "hovering" ? { kind: "camera-drag" } : state;
    case "camera-end":
      return state.kind === "camera-drag" ? IDLE : state;
    case "place-start":
      return { kind: "placing", block: event.block };
    case "place-end":
      return state.kind === "placing" ? IDLE : state;
    case "connect-start":
      if (state.kind !== "idle" && state.kind !== "hovering") return state;
      return { kind: "connecting", from: event.from };
    case "connect-end":
      return state.kind === "connecting" ? IDLE : state;
    case "transform-start":
      if (state.kind !== "idle" && state.kind !== "hovering") return state;
      return { kind: "transforming", id: event.id, mode: event.mode };
    case "cancel":
      return state.kind === "idle" ? state : IDLE;
  }
}

/** True while the user is in the middle of something (anything but idle or a plain hover). */
export const isActive = (s: Interaction): boolean => s.kind !== "idle" && s.kind !== "hovering";

/** Ids the current interaction is editing (their handles and labels stay on screen). */
export function activeIds(s: Interaction): readonly string[] {
  if (s.kind === "moving") return s.ids;
  if (s.kind === "selecting" || s.kind === "transforming") return [s.id];
  return [];
}
