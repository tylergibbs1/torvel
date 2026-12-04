import { type PanelLayout, panelCollapsed } from "../state/panels.ts";
import type { WorkspaceTab } from "../state/ui-store.ts";
import { propertiesShown } from "./commands.tsx";

const GAP = 16;
/** The status strip under a collapsed dock. */
const STRIP = 36;
/** The Properties rail shown while nothing is selected and the panel is folded. */
const RAIL = 44;
/** A canvas's floating chrome at the stage bottom: the minimap (104 px) above its 12 px inset. */
const CANVAS_CHROME = 116;

/** What the stage shows: a canvas with floating zoom and minimap controls, or a page. */
export type Stage = "canvas" | "page";
export const stageOf = (tab: WorkspaceTab): Stage =>
  tab === "process" || tab === "layout" || tab === "3d" ? "canvas" : "page";

/**
 * Where toasts sit: inside the stage, above the dock's top edge and left of Properties, so an
 * approval toast never covers the row whose Accept button it duplicates, or the Properties form.
 * On a canvas they also clear the floating zoom controls and the minimap.
 */
export function toastOffset(
  panels: PanelLayout,
  selection: readonly string[],
  stage: Stage,
): { bottom: number; right: number } {
  const dock = panels.panels.dock;
  const bottom = panelCollapsed(panels, "dock") ? STRIP : (dock?.size ?? 0);
  const props = panels.panels.properties;
  const right = propertiesShown(selection, panelCollapsed(panels, "properties"))
    ? (props?.size ?? 0)
    : RAIL;
  const floating = stage === "canvas" ? CANVAS_CHROME : 0;
  return { bottom: bottom + floating + GAP, right: right + GAP };
}
