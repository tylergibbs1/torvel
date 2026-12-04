import { describe, expect, it } from "vitest";
import { colors } from "../../../packages/ui/src/tokens.ts";
import { parseSavedTheme, resolveTheme, windowColors } from "../src/appearance.ts";

describe("window appearance", () => {
  it("uses the saved theme, else the system's, so the first frame matches the app", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme(null, true)).toBe("dark");
    expect(resolveTheme(null, false)).toBe("light");
  });

  it("paints the window in the canvas token and title bar glyphs in the text token", () => {
    expect(windowColors("dark")).toEqual({
      background: colors.dark.canvas,
      symbol: colors.dark.text,
    });
    expect(windowColors("light").background).toBe(colors.light.canvas);
  });

  it("reads only a well-formed saved theme", () => {
    expect(parseSavedTheme('{"theme":"light"}')).toBe("light");
    expect(parseSavedTheme('{"theme":"sepia"}')).toBeNull();
    expect(parseSavedTheme("nope")).toBeNull();
    expect(parseSavedTheme(null)).toBeNull();
  });
});
