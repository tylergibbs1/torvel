import type { KeyScope } from "./command-ids.ts";

/**
 * Focus scopes for keys (UI-ARCHITECTURE §9). A region opts in with `keyScope("timeline")`; while
 * focus is inside it, that scope's keys win over workspace keys. Inside the scope, a focused
 * control (a tab, a button, a menu item) keeps the keys it handles itself, so Space still presses
 * the focused button and the arrows still move between tabs; only an element marked as the
 * scope's own surface (`keySurface`) hands those keys to the scope's commands.
 */

const SCOPE_ATTR = "data-key-scope";
const SURFACE_ATTR = "data-key-surface";

/** Props that make an element a key scope. */
export const keyScope = (scope: Exclude<KeyScope, "workspace">) => ({ [SCOPE_ATTR]: scope });
/** Props for an element whose keys are its scope's commands (the timeline lanes, the ruler). */
export const keySurface = { [SURFACE_ATTR]: "" } as const;

/** The scopes keys resolve in at `target`, innermost first; always ends with "workspace". */
export function scopesAt(target: EventTarget | null): readonly KeyScope[] {
  const el = target instanceof Element ? target.closest(`[${SCOPE_ATTR}]`) : null;
  const scope = el?.getAttribute(SCOPE_ATTR);
  return scope === "timeline" ? ["timeline", "workspace"] : ["workspace"];
}

/** Keys that press a focused control. */
const ACTIVATE = new Set(["Space", "Enter"]);
/** Keys that move within a focused composite widget (tabs, menus, lists, trees, sliders). */
const NAVIGATE = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);
/** Plain buttons and links: they take the activation keys only. */
const PRESSABLE = ["button", "a[href]", "summary", '[role="button"]'].join(",");
const WIDGET = [
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="treeitem"]',
].join(",");

/** True when the focused control at `target` handles `key` itself, so a command must not. */
export function controlOwnsKey(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof Element) || target.closest(`[${SURFACE_ATTR}]`)) return false;
  if (ACTIVATE.has(key)) return target.matches(`${PRESSABLE},${WIDGET}`);
  if (NAVIGATE.has(key)) return target.matches(WIDGET);
  return false;
}
