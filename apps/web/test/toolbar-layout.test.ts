import { describe, expect, it } from "vitest";
import { COLLAPSE_ORDER, toolbarFit } from "../src/workspace/toolbar-layout.ts";

describe("toolbar collapse", () => {
  it("shows every control in place at a wide toolbar", () => {
    const fit = toolbarFit(1512);
    expect(fit.collapsed.size).toBe(0);
    expect(fit.overflow).toBe(false);
  });

  it("collapses in priority order as the toolbar narrows, never un-collapsing", () => {
    let previous = new Set<string>();
    for (let width = 1600; width >= 300; width -= 10) {
      const { collapsed } = toolbarFit(width);
      for (const item of previous) expect(collapsed.has(item as never)).toBe(true);
      previous = new Set(collapsed);
    }
    expect(previous.size).toBe(COLLAPSE_ORDER.length);
  });

  it("offers the overflow menu whenever a control has moved out of the toolbar", () => {
    // 200% browser zoom on a 1512px window leaves a 756px toolbar.
    const zoomed = toolbarFit(756);
    expect(zoomed.overflow).toBe(true);
    expect([...zoomed.collapsed]).toEqual(
      expect.arrayContaining(["agent", "theme", "history", "speed"]),
    );
    // Shrinking the search field to an icon alone needs no menu.
    const labelOnly = toolbarFit(1100);
    expect([...labelOnly.collapsed]).toEqual(["searchLabel"]);
    expect(labelOnly.overflow).toBe(false);
  });
});
