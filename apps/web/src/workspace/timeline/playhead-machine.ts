import type { RunStatus } from "../../data/types.ts";

/**
 * Whether the timeline is walking the playhead back (J). Reverse play lives on a paused run only:
 * it seeks the run back step by step, so anything that sets the run going again, stops it or
 * replaces it ends reverse play, wherever that came from (toolbar, agent, server).
 */
export type Playhead = { readonly kind: "still" } | { readonly kind: "reversing" };

export type PlayheadEvent =
  /** J. */
  | { readonly type: "reverse" }
  /** K, L, Space, Home, a step, or the playhead reaching 0. */
  | { readonly type: "stop" }
  /** The run's status changed. */
  | { readonly type: "run"; readonly status: RunStatus | null };

export const STILL: Playhead = { kind: "still" };
const REVERSING: Playhead = { kind: "reversing" };

/** The single transition function. An event that does not apply returns the same state. */
export function nextPlayhead(state: Playhead, event: PlayheadEvent): Playhead {
  switch (event.type) {
    case "reverse":
      return state.kind === "reversing" ? state : REVERSING;
    case "stop":
      return state.kind === "still" ? state : STILL;
    case "run":
      return state.kind === "reversing" && event.status !== "paused" ? STILL : state;
  }
}
