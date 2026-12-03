import { describe, expect, it } from "vitest";
import { fnv1a64, Pcg32, substream } from "../src/index.ts";

describe("PCG32", () => {
  it("matches the reference implementation (pcg32-demo, seed 42, sequence 54)", () => {
    const rng = new Pcg32(0, 42, 0, 54);
    const out = Array.from({ length: 6 }, () => rng.nextU32());
    expect(out).toEqual([0xa15c02b7, 0x7b47f409, 0xba1d3330, 0x83d2f293, 0xbfa4784b, 0xcbed606e]);
  });

  it("produces open-interval uniforms", () => {
    const rng = new Pcg32(1, 2, 3, 4);
    for (let i = 0; i < 10_000; i++) {
      const u = rng.nextOpen01();
      expect(u > 0 && u < 1).toBe(true);
    }
  });
});

describe("substreams", () => {
  it("are reproducible and distinct per seed, object and purpose", () => {
    const draw = (seed: number, id: string, purpose: string) =>
      substream(seed, id, purpose).nextU32();
    expect(draw(1, "proc", "process")).toBe(draw(1, "proc", "process"));
    const variants = new Set([
      draw(1, "proc", "process"),
      draw(2, "proc", "process"),
      draw(1, "proc2", "process"),
      draw(1, "proc", "failure"),
    ]);
    expect(variants.size).toBe(4);
  });

  it("hash with FNV-1a 64", () => {
    expect(fnv1a64("")).toBe(0xcbf29ce484222325n);
    expect(fnv1a64("a")).toBe(0xaf63dc4c8601ec8cn);
  });
});
