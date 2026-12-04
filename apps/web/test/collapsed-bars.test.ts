import { readFileSync } from "node:fs";
import { controlHeight } from "@torvel/ui";
import { describe, expect, it } from "vitest";
import { CARD_INSET_PX, FOLDED_BAR_PX } from "../src/workspace/PanelSplit.tsx";

// A folded panel sits beside other folded panels (Palette next to the run strip), so their
// heights must come from one place or the gutters between panels stop lining up.
const source = (file: string) =>
  readFileSync(new URL(`../src/workspace/${file}`, import.meta.url), "utf8");
const FOLDED_WRAPPER = /<div className="h-[\d.]+ shrink-0">\s*<PanelCard>/;

describe("folded panels", () => {
  for (const file of ["Shell.tsx", "LeftRail.tsx"]) {
    it(`${file} folds panels with the shared CollapsedPanelBar, not its own height`, () => {
      const text = source(file);
      expect(text).not.toMatch(FOLDED_WRAPPER);
      expect(text).toContain("<CollapsedPanelBar>");
    });
  }
});

describe("folded panel height", () => {
  // The run strip is a 32px header row (`controlHeight.header`), and the folded Palette in the
  // other column shares the same bar, so both line up at one height.
  it("is the 32px header row plus the card inset, for every folded panel", () => {
    expect(controlHeight.header).toBe(32);
    expect(FOLDED_BAR_PX).toBe(controlHeight.header + 2 * CARD_INSET_PX);
  });
});
