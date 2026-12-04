/**
 * Immutable undo/redo history. A "gesture" (e.g. a drag) can apply many transient updates
 * that collapse into a single undo step when it ends.
 */
export interface HistoryEntry<T> {
  state: T;
  label: string;
}

export interface History<T> {
  readonly past: readonly HistoryEntry<T>[];
  readonly present: T;
  readonly future: readonly HistoryEntry<T>[];
  /** Label describing how `present` was reached, used for "Undo <label>". */
  readonly presentLabel: string | null;
  /** State at the start of the open gesture, or null when no gesture is open. */
  readonly gestureBase: T | null;
}

export const HISTORY_LIMIT = 200;

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], presentLabel: null, gestureBase: null };
}

/** Label of a gesture that something else closed before its own end could name it. */
const INTERRUPTED_GESTURE = "Move";

/** Closes an open gesture as its own undo step, so whatever happens next keeps where it began. */
const settle = <T>(h: History<T>): History<T> =>
  h.gestureBase === null ? h : endGesture(h, INTERRUPTED_GESTURE);

export function commit<T>(h: History<T>, next: T, label: string): History<T> {
  if (next === h.present) return h;
  const s = settle(h);
  const past = [...s.past, { state: s.present, label: s.presentLabel ?? "" }].slice(-HISTORY_LIMIT);
  return { past, present: next, future: [], presentLabel: label, gestureBase: null };
}

export function undo<T>(h: History<T>): History<T> {
  const settled = settle(h);
  const prev = settled.past[settled.past.length - 1];
  if (!prev) return settled;
  return {
    past: settled.past.slice(0, -1),
    present: prev.state,
    future: [{ state: settled.present, label: settled.presentLabel ?? "" }, ...settled.future],
    presentLabel: prev.label || null,
    gestureBase: null,
  };
}

export function redo<T>(h: History<T>): History<T> {
  const [next, ...rest] = h.future;
  if (!next || h.gestureBase !== null) return h;
  return {
    past: [...h.past, { state: h.present, label: h.presentLabel ?? "" }],
    present: next.state,
    future: rest,
    presentLabel: next.label || null,
    gestureBase: null,
  };
}

export function beginGesture<T>(h: History<T>): History<T> {
  return h.gestureBase === null ? { ...h, gestureBase: h.present } : h;
}

/** Applies an update without recording it. Only allowed inside a gesture. */
export function transient<T>(h: History<T>, next: T): History<T> {
  if (h.gestureBase === null)
    throw new Error("transient update outside a gesture; call beginGesture first");
  return { ...h, present: next };
}

/** Abandons a gesture: the document goes back to where it began and nothing is recorded. */
export function cancelGesture<T>(h: History<T>): History<T> {
  return h.gestureBase === null ? h : { ...h, present: h.gestureBase, gestureBase: null };
}

export function endGesture<T>(h: History<T>, label: string): History<T> {
  const base = h.gestureBase;
  if (base === null) return h;
  if (base === h.present) return { ...h, gestureBase: null };
  const past = [...h.past, { state: base, label: h.presentLabel ?? "" }].slice(-HISTORY_LIMIT);
  return { past, present: h.present, future: [], presentLabel: label, gestureBase: null };
}

export const canUndo = (h: History<unknown>) =>
  h.past.length > 0 || (h.gestureBase !== null && h.gestureBase !== h.present);
export const canRedo = (h: History<unknown>) => h.future.length > 0;
