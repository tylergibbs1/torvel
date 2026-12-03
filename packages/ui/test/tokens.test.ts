import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BLOCK_STATES, STATE_SHAPE } from "../src/StatusDot.tsx";
import { type ColorToken, colors, fontSize, type ThemeName } from "../src/tokens.ts";
import { composite, contrast, deltaE, hue, hueDistance, type Vision } from "./color.ts";

/**
 * Every pairing the UI paints, declared as data and measured for both themes (WCAG 2.2 AA).
 * A token edit that breaks a pair fails here instead of waiting for an audit.
 */
const THEMES: readonly ThemeName[] = ["dark", "light"];
const SURFACES = ["bg", "surface-1", "surface-2", "surface-3"] as const satisfies ColorToken[];
const STATE_TOKENS = BLOCK_STATES.map(
  (s) => `state-${s === "offShift" ? "off-shift" : s}` as const,
) satisfies ColorToken[];
const SERIES = ["series-1", "series-2", "series-3", "series-4"] as const satisfies ColorToken[];

type Pair = {
  fg: ColorToken;
  /** Backdrop layers, bottom first. Alpha tokens are composited over the ones below. */
  on: readonly (ColorToken | `${ColorToken}/${number}`)[];
  min: number;
};

const TEXT = 4.5;
const NON_TEXT = 3;

const PAIRS: readonly Pair[] = [
  ...(
    [
      "text",
      "text-muted",
      "text-faint",
      "brand-text",
      "danger",
      "success",
      "warning",
    ] as const satisfies ColorToken[]
  ).flatMap((fg) => SURFACES.map((s) => ({ fg, on: [s], min: TEXT }))),
  // Filled controls.
  { fg: "brand-fg", on: ["brand"], min: TEXT },
  { fg: "run-fg", on: ["run"], min: TEXT },
  { fg: "run-fg", on: ["run-hover"], min: TEXT },
  // Text on its own tint (accent and danger badges, shadcn destructive button and its hover).
  ...(["surface-1", "surface-2"] as const).flatMap((s): Pair[] => [
    { fg: "brand-text", on: [s, "brand-soft"], min: TEXT },
    { fg: "danger", on: [s, "danger-soft"], min: TEXT },
    { fg: "danger", on: [s, "danger/0.2"], min: TEXT },
    { fg: "success", on: [s, "success/0.12"], min: TEXT },
    { fg: "warning", on: [s, "warning/0.14"], min: TEXT },
  ]),
  // Non-text (1.4.11): state glyphs, field frames, focus ring, chart series.
  ...STATE_TOKENS.flatMap((fg) => SURFACES.map((s) => ({ fg, on: [s], min: NON_TEXT }))),
  ...SURFACES.map((s) => ({ fg: "line-control" as const, on: [s], min: NON_TEXT })),
  ...SURFACES.map((s) => ({ fg: "brand" as const, on: [s], min: NON_TEXT })),
  ...SERIES.map((fg) => ({ fg, on: ["surface-1"] as const, min: NON_TEXT })),
];

function layer(theme: ThemeName, ref: Pair["on"][number]): string {
  const [token, alpha] = ref.split("/") as [ColorToken, string | undefined];
  const value = colors[theme][token];
  if (!alpha) return value;
  const hex = /^#(..)(..)(..)$/.exec(value);
  if (!hex) throw new Error(`${token} must be hex to take an alpha`);
  const [r, g, b] = hex.slice(1).map((h) => Number.parseInt(h, 16));
  return `rgb(${r} ${g} ${b} / ${alpha})`;
}

const rgb = (theme: ThemeName, token: ColorToken) => composite(colors[theme][token]);

describe.each(THEMES)("%s theme contrast", (theme) => {
  it.each(PAIRS.map((p) => [`${p.fg} on ${p.on.join(" + ")}`, p] as const))(
    "%s",
    (_, { fg, on, min }) => {
      const bg = composite(...on.map((l) => layer(theme, l)));
      const fgRgb = composite(...on.map((l) => layer(theme, l)), colors[theme][fg]);
      expect(contrast(fgRgb, bg)).toBeGreaterThanOrEqual(min);
    },
  );
});

describe.each(THEMES)("%s theme colour meaning", (theme) => {
  const brandHue = hue(rgb(theme, "brand"));
  const chromaticStates = STATE_TOKENS.filter((s) => hue(rgb(theme, s)) !== null);

  it("keeps every status hue at least 15° from the brand accent", () => {
    for (const s of chromaticStates)
      expect(hueDistance(hue(rgb(theme, s)) ?? 0, brandHue ?? 0), s).toBeGreaterThanOrEqual(15);
  });

  it("keeps scenario series apart from each other for every colour vision", () => {
    for (const vision of ["normal", "protan", "deutan", "tritan"] satisfies Vision[])
      for (const [i, a] of SERIES.entries())
        for (const b of SERIES.slice(i + 1))
          expect(
            deltaE(rgb(theme, a), rgb(theme, b), vision),
            `${a}/${b} ${vision}`,
          ).toBeGreaterThanOrEqual(9);
  });

  it("keeps scenario series off every state hue and the brand hue", () => {
    for (const series of SERIES) {
      const h = hue(rgb(theme, series));
      for (const ref of [...chromaticStates, "brand" as const]) {
        expect(
          deltaE(rgb(theme, series), rgb(theme, ref)),
          `${series}/${ref}`,
        ).toBeGreaterThanOrEqual(9);
        if (h !== null)
          expect(
            hueDistance(h, hue(rgb(theme, ref)) ?? 0),
            `${series}/${ref}`,
          ).toBeGreaterThanOrEqual(20);
      }
    }
  });
});

describe("block states", () => {
  it("give every state its own shape, so colour never carries a state alone", () => {
    const shapes = BLOCK_STATES.map((s) => STATE_SHAPE[s]);
    expect(new Set(shapes).size).toBe(BLOCK_STATES.length);
  });
});

describe("type scale", () => {
  it("is exactly DESIGN.md's scale, with 11 px as the floor", () => {
    expect(Object.keys(fontSize).map(Number)).toEqual([11, 12, 13, 15, 20, 32, 56]);
  });

  it("is not hand-written in styles.css (it is generated into tokens.css)", () => {
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    expect(css).not.toMatch(/--text-\d+:/);
  });
});
