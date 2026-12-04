import { describe, expect, it } from "vitest";
import { RAMPS } from "../src/ramps.ts";
import { inkColorFor, luma, SCENE_THEMES } from "../src/scene-themes.ts";
import { colors } from "../src/tokens.ts";
import { composite, deltaE, hue, hueDistance, parseColor } from "./color.ts";

/** `#rrggbb` at opacity `a`, as `composite` reads it. */
const withAlpha = (hex: string, a: number) => {
  const [r, g, b] = parseColor(hex);
  return `rgb(${r} ${g} ${b} / ${a})`;
};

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

  // Violet means selection and focus. Anything a canvas paints as data (entity tokens, the
  // hover outline, every ramp stop) must read as not-the-accent: the token tests' ΔE ≥ 9 and
  // hue ≥ 15° rule, applied to the scene's own colours.
  for (const [name, theme] of Object.entries(SCENE_THEMES)) {
    it(`${name}: keeps data colours off the violet accent`, () => {
      const accent = composite(colors[theme.appearance].accent);
      const accentHue = hue(accent) ?? 0;
      const data = {
        "entity.normal": theme.entity.normal,
        "entity.rework": theme.entity.rework,
        "outline.hover": theme.outline.hover,
        "movement.walker": theme.movement.walker,
        "movement.vehicle": theme.movement.vehicle,
        ...Object.fromEntries(
          Object.entries(theme.movement.area).map(([k, hex]) => [`movement.area.${k}`, hex]),
        ),
        ...Object.fromEntries(
          Object.entries(theme.space.area).map(([k, hex]) => [`space.area.${k}`, hex]),
        ),
        ...Object.fromEntries(
          Object.entries(theme.movement.signal).map(([k, hex]) => [`movement.signal.${k}`, hex]),
        ),
        ...Object.fromEntries(
          Object.entries(RAMPS).flatMap(([kind, stops]) =>
            stops.map((hex, i) => [`${kind}[${i}]`, hex] as const),
          ),
        ),
      };
      for (const [role, hex] of Object.entries(data)) {
        const c = composite(hex);
        expect(deltaE(c, accent), role).toBeGreaterThanOrEqual(9);
        const h = hue(c);
        if (h !== null) expect(hueDistance(h, accentHue), role).toBeGreaterThanOrEqual(15);
      }
    });
  }

  // A selection hidden behind a rack still shows: its occluded edge is the violet accent (the
  // selection colour), and a hovered object's occluded edge is its hover colour dimmed toward
  // the backdrop, so what is behind reads quieter than what is in front.
  for (const [name, theme] of Object.entries(SCENE_THEMES)) {
    it(`${name}: draws occluded selection in the accent and occluded hover dimmed`, () => {
      expect(theme.outline.occluded).toBe(colors[theme.appearance].accent);
      const bg = composite(theme.background);
      const front = deltaE(composite(theme.outline.hover), bg);
      const behind = deltaE(composite(theme.outline.hoverOccluded), bg);
      expect(behind).toBeLessThan(front);
      expect(behind).toBeGreaterThan(front * 0.35);
    });
  }

  // Floor paint (aisle and road edges) marks where walking units and vehicles go; it must read
  // against the ground in both themes, not fade into it.
  for (const [name, theme] of Object.entries(SCENE_THEMES)) {
    it(`${name}: paints floor edges well apart from the ground`, () => {
      expect(
        deltaE(composite(theme.movement.roadEdge), composite(theme.ground)),
      ).toBeGreaterThanOrEqual(25);
    });
  }

  // Area rules (no-go, speed limit, service, parking, traffic zone) are washes over the floor;
  // each must read as its own colour against the ground, painted at the theme's opacity.
  for (const [name, theme] of Object.entries(SCENE_THEMES)) {
    it(`${name}: tints every area rule well apart from the ground`, () => {
      const ground = composite(theme.ground);
      for (const [role, hex] of Object.entries(theme.space.area)) {
        const wash = composite(theme.ground, withAlpha(hex, theme.space.areaOpacity));
        expect(deltaE(wash, ground), role).toBeGreaterThanOrEqual(15);
      }
    });
  }

  it("inks dark lines on light scenes and lifted lines on dark ones", () => {
    expect(inkColorFor(SCENE_THEMES.light.background)).toBe("#1a1d24");
    const dark = inkColorFor(SCENE_THEMES.dark.background);
    expect(luma(dark)).toBeGreaterThan(luma(SCENE_THEMES.dark.background));
    expect(luma(dark)).toBeLessThan(0.6);
  });
});
