import { describe, expect, it } from "vitest";
import {
  CELL_TINT_ALPHA,
  type Cvd,
  colors,
  deltaE,
  HATCH,
  inkOn,
  oklab,
  RAMPS,
  sampleRamp,
  simulateCvd,
  verdictRampPosition,
} from "../src/index.ts";
import {
  composite,
  contrast,
  parseColor,
  deltaE as perceivedDistance,
  type Vision,
} from "./color.ts";

const N = 9;
const samples = (kind: "sequential" | "diverging") =>
  Array.from({ length: N }, (_, i) => sampleRamp(kind, i / (N - 1)));
const CVDS: readonly Cvd[] = ["protan", "deutan", "tritan"];

describe("analysis ramps", () => {
  it("sample their end stops exactly and clamp outside 0…1", () => {
    expect(sampleRamp("sequential", 0)).toBe(RAMPS.sequential[0]);
    expect(sampleRamp("sequential", 1)).toBe(RAMPS.sequential.at(-1));
    expect(sampleRamp("sequential", -3)).toBe(RAMPS.sequential[0]);
    expect(sampleRamp("diverging", 9)).toBe(RAMPS.diverging.at(-1));
    expect(sampleRamp("sequential", Number.NaN)).toBe(RAMPS.sequential[0]);
  });

  it("sequential: lightness rises monotonically, for everyone", () => {
    const seen = [(h: string) => oklab(h), ...CVDS.map((c) => (h: string) => simulateCvd(h, c))];
    for (const look of seen) {
      const L = samples("sequential").map((h) => look(h).L);
      for (let i = 1; i < L.length; i++) expect(L[i]).toBeGreaterThan(L[i - 1] as number);
    }
  });

  it("sequential: neighbouring steps stay distinguishable under every CVD", () => {
    for (const cvd of CVDS) {
      const s = samples("sequential").map((h) => simulateCvd(h, cvd));
      for (let i = 1; i < s.length; i++)
        expect(deltaE(s[i] as never, s[i - 1] as never)).toBeGreaterThan(0.03);
    }
  });

  it("diverging: lightness is symmetric about a neutral, near-grey middle", () => {
    const s = samples("diverging").map(oklab);
    const mid = s[(N - 1) / 2];
    expect(Math.hypot(mid?.a ?? 1, mid?.b ?? 1)).toBeLessThan(0.02);
    for (let i = 0; i < (N - 1) / 2; i++) {
      const lo = s[i] as never as { L: number };
      const hi = s[N - 1 - i] as never as { L: number };
      expect(Math.abs(lo.L - hi.L)).toBeLessThan(0.06);
      expect(lo.L).toBeLessThan((mid?.L ?? 0) + 0.001);
    }
  });

  it("diverging: the two arms stay apart under every CVD", () => {
    for (const cvd of CVDS) {
      for (let i = 0; i < (N - 1) / 2; i++) {
        const lo = simulateCvd(samples("diverging")[i] as string, cvd);
        const hi = simulateCvd(samples("diverging")[N - 1 - i] as string, cvd);
        expect(deltaE(lo, hi)).toBeGreaterThan(0.05);
      }
    }
  });

  it("never comes close to the violet accent", () => {
    for (const theme of ["dark", "light"] as const) {
      const accent = oklab(colors[theme].accent);
      for (const h of [...samples("sequential"), ...samples("diverging")])
        expect(deltaE(oklab(h), accent)).toBeGreaterThan(0.12);
    }
  });
});

/** `hex` at `alpha` as the rgb() form the colour helpers composite. */
const withAlpha = (hex: string, alpha: number) => {
  const [r, g, b] = parseColor(hex);
  return `rgb(${r} ${g} ${b} / ${alpha})`;
};
const CARDS = ["surface-1", "surface-2", "bg"] as const;
const VISIONS: readonly Vision[] = ["normal", "protan", "deutan", "tritan"];

describe("data colour on tables and tiles", () => {
  it("cell tints keep body text at 4.5:1 on every card surface, both themes", () => {
    for (const theme of ["dark", "light"] as const)
      for (const surface of CARDS)
        for (const hex of samples("diverging")) {
          const cell = composite(colors[theme][surface], withAlpha(hex, CELL_TINT_ALPHA));
          const text = composite(colors[theme].text);
          expect(contrast(text, cell), `${theme} ${surface} ${hex}`).toBeGreaterThanOrEqual(4.5);
        }
  });

  it("better and worse sit on opposite arms, never on the neutral middle", () => {
    for (const s of [0, 0.3, 1]) {
      expect(verdictRampPosition("better", s)).toBeLessThan(0.5 - 0.15);
      expect(verdictRampPosition("worse", s)).toBeGreaterThan(0.5 + 0.15);
    }
    expect(verdictRampPosition("better", 1)).toBe(0);
    expect(verdictRampPosition("worse", 1)).toBe(1);
    expect(verdictRampPosition("better", 0.2)).toBeGreaterThan(verdictRampPosition("better", 0.8));
  });

  it("even the weakest judged tint stays visible against an untinted cell, for everyone", () => {
    for (const theme of ["dark", "light"] as const)
      for (const verdict of ["better", "worse"] as const) {
        const hex = sampleRamp("diverging", verdictRampPosition(verdict, 0));
        const card = composite(colors[theme]["surface-1"]);
        const tinted = composite(colors[theme]["surface-1"], withAlpha(hex, CELL_TINT_ALPHA));
        for (const v of VISIONS)
          expect(perceivedDistance(card, tinted, v), `${theme} ${verdict} ${v}`).toBeGreaterThan(3);
      }
  });

  it("labels on full-strength sequential tiles get an ink with 4.5:1", () => {
    for (const hex of samples("sequential")) {
      const tile = composite(hex);
      expect(contrast(composite(inkOn(hex)), tile), hex).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("the infeasible hatch is a visible texture: stripe 3:1 on its base, both themes", () => {
    for (const theme of ["dark", "light"] as const) {
      const stripe = composite(colors[theme][HATCH.stripe]);
      const base = composite(colors[theme][HATCH.base]);
      expect(contrast(stripe, base), theme).toBeGreaterThanOrEqual(3);
    }
  });
});
