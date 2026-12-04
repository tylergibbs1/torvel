import type { SceneTheme } from "@torvel/ui";

/**
 * One outline pass. `xRay` is `true` by type: a selected or hovered machine behind a rack still
 * draws its edge through it (the pass's mask is drawn without the scene's depth test, then the
 * covered part takes the `hidden` colour), so nothing selected can disappear behind something else.
 */
export interface OutlineStyle {
  readonly visible: string;
  readonly hidden: string;
  readonly xRay: true;
  readonly strength: number;
  /** Pulses per second; 0 holds still. */
  readonly pulse: number;
}

/** Selection and hover outlines for a scene theme (UI-ARCHITECTURE §10). */
export function outlineStyles(theme: SceneTheme): {
  readonly selected: OutlineStyle;
  readonly hovered: OutlineStyle;
} {
  return {
    selected: {
      visible: theme.outline.selected,
      hidden: theme.outline.occluded,
      xRay: true,
      strength: 4,
      pulse: 0,
    },
    hovered: {
      visible: theme.outline.hover,
      hidden: theme.outline.hoverOccluded,
      xRay: true,
      strength: 3,
      pulse: 0.35,
    },
  };
}
