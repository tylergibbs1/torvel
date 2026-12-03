/**
 * Which toolbar controls give way as the toolbar narrows (small windows, 200% zoom). Pure, so the
 * order is testable. Nothing is ever dropped: a control either shrinks in place or moves into the
 * overflow menu, which is shown whenever anything has moved.
 *
 * Always in place: logo, project name, scenario, Run / Step / Stop and the model clock.
 */

/** In collapse order: the first entry gives way first. */
export const COLLAPSE_ORDER = [
  /** The search field shrinks to an icon button. */
  { item: "searchLabel", below: 1200 },
  /** The clock drops its "Model time" label and keeps the time. */
  { item: "clockLabel", below: 1080 },
  { item: "agent", below: 980 },
  { item: "theme", below: 980 },
  { item: "history", below: 880 },
  { item: "speed", below: 800 },
  { item: "search", below: 720 },
] as const;

export type ToolbarItem = (typeof COLLAPSE_ORDER)[number]["item"];

/** Items that move into the overflow menu (the rest shrink in place). */
const OVERFLOWS: ReadonlySet<ToolbarItem> = new Set([
  "agent",
  "theme",
  "history",
  "speed",
  "search",
]);

export interface ToolbarFit {
  collapsed: ReadonlySet<ToolbarItem>;
  /** True when at least one control lives in the overflow menu. */
  overflow: boolean;
}

/** `width` is the toolbar's own width in CSS px (so browser zoom is already accounted for). */
export function toolbarFit(width: number): ToolbarFit {
  const collapsed = new Set<ToolbarItem>(
    COLLAPSE_ORDER.filter((c) => width < c.below).map((c) => c.item),
  );
  return { collapsed, overflow: [...collapsed].some((i) => OVERFLOWS.has(i)) };
}
