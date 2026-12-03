import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * Layout ⇄ 3D split view (adapted from Pascal editor's view layout, MIT). When split, the
 * Layout and 3D tabs both show the plan beside the 3D scene; `ratio` is the plan pane's share
 * of the stage width. Selection, ids and the run clock live elsewhere and are shared by both.
 */
export const MIN_PANE_RATIO = 0.15;
export const MAX_PANE_RATIO = 0.85;

export interface ViewLayout {
  readonly split: boolean;
  /** Width of the plan (left) pane as a fraction of the stage. */
  readonly ratio: number;
}

export const DEFAULT_VIEW_LAYOUT: ViewLayout = { split: false, ratio: 0.5 };

export function clampPaneRatio(value: unknown): number {
  if (!(typeof value === "number" && Number.isFinite(value))) return DEFAULT_VIEW_LAYOUT.ratio;
  return Math.min(MAX_PANE_RATIO, Math.max(MIN_PANE_RATIO, value));
}

/** Parses a stored layout at the boundary; anything malformed falls back to the default. */
export function parseViewLayout(value: unknown): ViewLayout {
  const v = value as Partial<ViewLayout> | null | undefined;
  return { split: v?.split === true, ratio: clampPaneRatio(v?.ratio) };
}

/** Which spatial panes are on screen for the active workspace tab. */
export function visiblePanes(
  layout: ViewLayout,
  tab: string,
): { readonly plan: boolean; readonly scene: boolean } {
  if (tab !== "layout" && tab !== "3d") return { plan: false, scene: false };
  if (layout.split) return { plan: true, scene: true };
  return { plan: tab === "layout", scene: tab === "3d" };
}

interface ViewLayoutState extends ViewLayout {
  toggleSplit(): void;
  setRatio(ratio: number): void;
}

export const useViewLayout = create<ViewLayoutState>()(
  persist(
    (set, get) => ({
      ...DEFAULT_VIEW_LAYOUT,
      toggleSplit: () => set({ split: !get().split }),
      setRatio: (ratio) => set({ ratio: clampPaneRatio(ratio) }),
    }),
    {
      name: "unbuilt.view-layout",
      version: 1,
      partialize: (s) => ({ split: s.split, ratio: s.ratio }),
      merge: (persisted, current) => ({ ...current, ...parseViewLayout(persisted) }),
    },
  ),
);
