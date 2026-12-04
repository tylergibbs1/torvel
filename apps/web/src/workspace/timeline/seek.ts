/**
 * Scrubbing sends seeks as fast as the source can take them and no faster. A backward seek
 * replays the run from the start (deterministic, but it costs time), so a drag that asked for a
 * seek on every pointer move would queue work the user has already moved past. The seeker keeps
 * only the latest target and sends it once the previous seek has had time to land: at most one
 * per frame, and after a slow seek twice its cost, so the page keeps responding.
 */

export interface SeekerDeps {
  /** Moves the run to `seconds` of model time (WorkspaceSource.seekRun). */
  readonly seek: (seconds: number) => void;
  readonly now: () => number;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
}

/** Shortest gap between two seeks: one display frame. */
export const MIN_SEEK_GAP_MS = 16;

export interface Seeker {
  /** Asks for a seek to `ms`; replaces any request not yet sent. */
  request(ms: number): void;
  /** The target not yet sent, if any. */
  readonly pending: number | null;
}

export function createSeeker(deps: SeekerDeps): Seeker {
  let pending: number | null = null;
  let scheduled = false;
  let nextAt = 0;

  const flush = () => {
    scheduled = false;
    if (pending === null) return;
    const ms = pending;
    pending = null;
    const t0 = deps.now();
    deps.seek(ms / 1000);
    const cost = deps.now() - t0;
    nextAt = deps.now() + Math.max(MIN_SEEK_GAP_MS, 2 * cost);
  };

  return {
    request(ms) {
      pending = Math.max(0, ms);
      if (scheduled) return;
      scheduled = true;
      deps.setTimer(flush, Math.max(0, nextAt - deps.now()));
    },
    get pending() {
      return pending;
    },
  };
}
