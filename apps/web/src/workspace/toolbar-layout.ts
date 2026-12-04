/**
 * Which toolbar controls give way as the toolbar narrows (small windows, 200% zoom). Pure, so the
 * order is testable. Nothing is ever dropped: a control either shrinks in place or moves into the
 * More menu, which is always shown and also holds undo, redo and the theme.
 *
 * Always in place: logo, project name, scenario, Run (with Step, Stop and speed once a run
 * exists) and the More menu. The model clock lives in the dock's status strip.
 */
import { type RunPhase, runIsLive } from "../state/run-phase.ts";

/** The controls in the toolbar on first open, in order (docs/audits/density.md item 5). */
export const IN_PLACE_AT_REST = ["scenario", "run", "search", "agent", "more"] as const;

/** In collapse order: the first entry gives way first. */
export const COLLAPSE_ORDER = [
  /** The search field shrinks to an icon button. */
  { item: "searchLabel", below: 1100 },
  { item: "agent", below: 880 },
  { item: "speed", below: 800 },
  { item: "search", below: 640 },
] as const;

export type ToolbarItem = (typeof COLLAPSE_ORDER)[number]["item"];

export interface ToolbarFit {
  collapsed: ReadonlySet<ToolbarItem>;
}

/** `width` is the toolbar's own width in CSS px (so browser zoom is already accounted for). */
export function toolbarFit(width: number): ToolbarFit {
  return {
    collapsed: new Set<ToolbarItem>(
      COLLAPSE_ORDER.filter((c) => width < c.below).map((c) => c.item),
    ),
  };
}

/**
 * The run cluster for a run phase: the toggle's label, and whether Step, Stop and speed show.
 * They show only while the run can still change; a finished, stopped or failed run leaves Run
 * alone to start again (their slot stays laid out, so Run never moves).
 */
export function runCluster(phase: RunPhase): {
  toggle: "run" | "pause" | "resume";
  extras: boolean;
} {
  return {
    toggle: phase.kind === "running" ? "pause" : phase.kind === "paused" ? "resume" : "run",
    extras: runIsLive(phase),
  };
}
