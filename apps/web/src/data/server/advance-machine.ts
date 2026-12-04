/**
 * The requests that move a server playback: at most one in flight, at most one waiting. A step or
 * seek asked for while the job is still starting, or while a request is in flight, waits for its
 * turn; the frame loop's advance never waits (the next frame asks again).
 */
export type Ask =
  | { readonly kind: "step" }
  | { readonly kind: "seek"; readonly toMs: number }
  | { readonly kind: "advance"; readonly byMs: number };

/** What waits for its turn: a step, a seek, or a seek with a step after it. */
export type Queued =
  | { readonly kind: "step" }
  | { readonly kind: "seek"; readonly toMs: number; readonly thenStep: boolean };

export type Advance =
  /** The job has not started: nothing can be sent yet. */
  | { readonly kind: "waiting"; readonly next: Queued | null }
  | { readonly kind: "idle" }
  | { readonly kind: "busy"; readonly current: Ask; readonly next: Queued | null }
  /** The run ended (stopped or failed): nothing is sent any more. */
  | { readonly kind: "ended" };

export type AdvanceEvent =
  | { readonly type: "ask"; readonly ask: Ask }
  /** The job started; its first request goes out at once. */
  | { readonly type: "started"; readonly first: Ask }
  /** The request in flight returned (answered or failed). */
  | { readonly type: "landed" }
  | { readonly type: "end" };

export const WAITING: Advance = { kind: "waiting", next: null };
const IDLE: Advance = { kind: "idle" };
const ENDED: Advance = { kind: "ended" };

/**
 * `ask` behind what already waits. A seek replaces whatever waits (it puts the playhead somewhere
 * new, so an earlier step is moot); a step after a seek runs from where the seek lands.
 */
function enqueue(next: Queued | null, ask: Ask): Queued | null {
  switch (ask.kind) {
    case "advance":
      return next;
    case "seek":
      return { kind: "seek", toMs: ask.toMs, thenStep: false };
    case "step":
      return next?.kind === "seek" ? { ...next, thenStep: true } : { kind: "step" };
  }
}

/** The request to send for what waited, and what waits after it. */
function dequeue(next: Queued): Advance {
  if (next.kind === "step") return { kind: "busy", current: { kind: "step" }, next: null };
  return {
    kind: "busy",
    current: { kind: "seek", toMs: next.toMs },
    next: next.thenStep ? { kind: "step" } : null,
  };
}

/** The single transition function. An event that does not apply returns the same state. */
export function nextAdvance(state: Advance, event: AdvanceEvent): Advance {
  if (state.kind === "ended") return state;
  switch (event.type) {
    case "end":
      return ENDED;
    case "ask":
      if (state.kind === "idle") return { kind: "busy", current: event.ask, next: null };
      if (event.ask.kind === "advance") return state;
      return { ...state, next: enqueue(state.next, event.ask) };
    case "started":
      return state.kind === "waiting"
        ? { kind: "busy", current: event.first, next: state.next }
        : state;
    case "landed":
      if (state.kind !== "busy") return state;
      return state.next === null ? IDLE : dequeue(state.next);
  }
}

/** The request a transition sends, if any: the new one in flight. */
export function sent(before: Advance, after: Advance): Ask | null {
  if (after.kind !== "busy") return null;
  return before.kind === "busy" && before.current === after.current ? null : after.current;
}
