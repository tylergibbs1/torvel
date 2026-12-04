import { describe, expect, it } from "vitest";
import { LABEL_FONT } from "../src/workspace/layout/labels.ts";
import { rulerTicks } from "../src/workspace/layout/rulers.ts";

describe("plan rulers", () => {
  // A 220 m site seen whole: 5 m ticks were 20 px apart and their labels ran together.
  it.each([4, 8, 20, 60])("keeps labels apart at %i px per metre", (pxPerMetre) => {
    const ticks = rulerTicks(220, pxPerMetre);
    const widest = String(ticks.at(-1)).length * LABEL_FONT * 0.62;
    const gap = ((ticks[1] ?? 0) - (ticks[0] ?? 0)) * pxPerMetre;
    expect(gap).toBeGreaterThan(widest + 6);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBeLessThanOrEqual(220);
  });

  it("ticks every 5 m at the usual zoom", () => {
    expect(rulerTicks(20, 20)).toEqual([0, 5, 10, 15, 20]);
  });
});
