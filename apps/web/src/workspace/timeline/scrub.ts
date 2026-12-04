import type { PointerEvent as ReactPointerEvent } from "react";
import type { TimeWindow } from "./time-window.ts";
import { msAt } from "./time-window.ts";
import { seekTo } from "./timeline-store.ts";

/**
 * Pointer handlers that turn a horizontal surface (the Timeline's time axis, the strip's mini
 * ruler) into a scrubber: press to jump the playhead, drag to scrub, release to stay. The
 * pointer is captured, so a drag that leaves the surface keeps scrubbing.
 */
/**
 * The window each surface had when its drag began. The scale is fixed for the whole drag: a
 * forward scrub records more of the run, which can widen the fitted window, and the time under
 * the pointer must not jump when it does. Kept per element, not per handler object, because the
 * surface re-renders (and makes new handlers) on every seek.
 */
const held = new WeakMap<Element, TimeWindow>();

export function scrubHandlers(window: () => TimeWindow | null, enabled: boolean) {
  const at = (e: ReactPointerEvent<HTMLElement>) => {
    const w = held.get(e.currentTarget) ?? window();
    if (w === null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(0, e.clientX - rect.left), rect.width);
    seekTo(msAt(w, rect.width, x));
  };
  return {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (!enabled || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.focus({ preventScroll: true });
      const w = window();
      if (w !== null) held.set(e.currentTarget, w);
      at(e);
    },
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      if (enabled && e.currentTarget.hasPointerCapture(e.pointerId)) at(e);
    },
    onPointerUp(e: ReactPointerEvent<HTMLElement>) {
      held.delete(e.currentTarget);
      if (e.currentTarget.hasPointerCapture(e.pointerId))
        e.currentTarget.releasePointerCapture(e.pointerId);
    },
  };
}
