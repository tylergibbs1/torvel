import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ADORNMENT,
  adornmentVars,
  asZoom,
  toCanvas,
} from "../src/workspace/canvas/screen-space.ts";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

/** CSS rules (selector, body) whose selector names one of `needles`. */
function rules(css: string, needles: readonly string[]): { selector: string; body: string }[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ selector: (m[1] ?? "").trim(), body: m[2] ?? "" }))
    .filter((r) => needles.some((n) => r.selector.includes(n)));
}

const SIZE_PROPS = /^(width|height|border|border-width|border-radius|box-shadow|outline-width)$/;
/** A non-zero pixel length, e.g. `7px` or `1.5px` (`0px` is fine at any zoom). */
const FIXED_PX = /(?<![\w.-])(?!0px)\d*\.?\d+px\b/;

describe("canvas adornments stay the same size on screen at every zoom", () => {
  it("sizes the selection ring and ports in screen pixels, not canvas pixels", () => {
    for (const z of [0.25, 0.5, 1, 2.5]) {
      const vars = adornmentVars(asZoom(z));
      const onScreen = (name: keyof typeof vars) => Number.parseFloat(vars[name]) * z;
      expect(onScreen("--adorn-port")).toBeCloseTo(ADORNMENT.port);
      expect(onScreen("--adorn-ring")).toBeCloseTo(ADORNMENT.ring);
      expect(onScreen("--adorn-halo")).toBeCloseTo(ADORNMENT.halo);
    }
  });

  it("converts a screen length to canvas units by dividing by the zoom", () => {
    expect(toCanvas(ADORNMENT.snapDistance, asZoom(0.5))).toBe(16);
    expect(toCanvas(ADORNMENT.snapDistance, asZoom(2))).toBe(4);
  });

  it("rejects a zoom that is not a positive finite number", () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => asZoom(bad)).toThrow();
  });

  it("sizes every React Flow adornment in app.css from the zoom variables", () => {
    const found = rules(read("../src/app.css"), [".react-flow__handle", ".flow-selected"]);
    expect(found.length).toBeGreaterThan(0);
    const fixed = found.flatMap((r) =>
      r.body
        .split(";")
        .map((d) => d.trim())
        .filter((d) => {
          const [prop, ...value] = d.split(":");
          return SIZE_PROPS.test((prop ?? "").trim()) && FIXED_PX.test(value.join(":"));
        })
        .map((d) => `${r.selector} { ${d} }`),
    );
    expect(fixed).toEqual([]);
  });

  // An unset size variable is not 0: `width: var(--adorn-x)` falls back to auto, and a state
  // glyph sized that way grew over the block's name. Every one read is one the canvas writes
  // (process-adornment-vars.test.tsx checks it writes them from the first render).
  it("reads only adornment variables the canvas writes", () => {
    const written = new Set(Object.keys(adornmentVars(asZoom(1))));
    const sources = readdirSync(new URL("../src/", import.meta.url), { recursive: true })
      .map(String)
      .filter((f) => /\.(css|tsx?)$/.test(f))
      .map((f) => read(`../src/${f}`))
      .join("\n");
    const used = new Set([...sources.matchAll(/var\((--adorn-[a-z-]+)/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter((v) => !written.has(v as string))).toEqual([]);
  });

  it("marks a selected block with the zoom-aware ring, not a fixed-pixel edge utility", () => {
    const node = read("../src/workspace/process/BlockNode.tsx");
    expect(node).toContain("flow-selected");
    expect(node).not.toMatch(/selected \? "edge-/);
  });
});
