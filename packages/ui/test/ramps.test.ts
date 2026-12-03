import { describe, expect, it } from "vitest";
import { type Cvd, colors, deltaE, oklab, RAMPS, sampleRamp, simulateCvd } from "../src/index.ts";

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
