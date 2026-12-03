import { describe, expect, it } from "vitest";
import { inkColorFor, luma, SCENE_THEMES } from "../src/scene-themes.ts";

describe("scene themes", () => {
  for (const [name, theme] of Object.entries(SCENE_THEMES)) {
    it(`${name}: clay stays matte (albedo ≤ 0.83 per channel)`, () => {
      for (const hex of Object.values(theme.clay)) {
        for (let i = 1; i < 7; i += 2)
          expect(Number.parseInt(hex.slice(i, i + 2), 16) / 255).toBeLessThanOrEqual(0.831);
      }
    });
    it(`${name}: appearance matches the backdrop`, () => {
      expect(luma(theme.background) > 0.5).toBe(theme.appearance === "light");
    });
  }

  it("inks dark lines on light scenes and lifted lines on dark ones", () => {
    expect(inkColorFor(SCENE_THEMES.light.background)).toBe("#1a1d24");
    const dark = inkColorFor(SCENE_THEMES.dark.background);
    expect(luma(dark)).toBeGreaterThan(luma(SCENE_THEMES.dark.background));
    expect(luma(dark)).toBeLessThan(0.6);
  });
});
