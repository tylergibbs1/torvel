import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseColour, toOklab } from "../scripts/conformance/colour.ts";
import {
  type Baseline,
  buildReport,
  ratchet,
  type ScenarioResult,
  zeroCounts,
} from "../scripts/conformance/report.ts";
import {
  checkSample,
  type Finding,
  matchColour,
  type RuleId,
  textContrast,
} from "../scripts/conformance/rules.ts";
import type { ElementSample } from "../scripts/conformance/sample.ts";
import { buildTokenSet, designMdExtras, parseShadow } from "../scripts/conformance/token-set.ts";
import { colors, shadows } from "../src/tokens.ts";

const designMd = readFileSync(new URL("../../../docs/DESIGN.md", import.meta.url), "utf8");
const dark = buildTokenSet("dark", designMd);
const light = buildTokenSet("light", designMd);

/** A conforming dark-theme text element; each test overrides what it is about. */
function sample(over: {
  text?: string | null;
  tag?: string;
  style?: Partial<ElementSample["style"]>;
  roles?: Partial<ElementSample["roles"]>;
  rest?: Partial<Omit<ElementSample, "style" | "roles">>;
}): ElementSample {
  return {
    selector: "[data-handle=test] span",
    tag: over.tag ?? "span",
    theme: "dark",
    text: over.text === undefined ? "Arrivals" : over.text,
    placeholder: false,
    width: 120,
    height: 28,
    scale: 1,
    svgShape: false,
    backdrop: ["rgba(0, 0, 0, 0)", "rgb(24, 24, 27)"],
    opacity: 1,
    truncated: false,
    hasFullText: false,
    ...over.rest,
    roles: {
      selected: false,
      focus: false,
      primary: false,
      run: false,
      disabled: false,
      brand: false,
      thirdPartyLogo: false,
      invalid: false,
      ...over.roles,
    },
    style: {
      color: "rgb(250, 250, 250)",
      placeholderColor: "rgb(250, 250, 250)",
      backgroundColor: "rgba(0, 0, 0, 0)",
      borderColor: ["rgb(0, 0, 0)", "rgb(0, 0, 0)", "rgb(0, 0, 0)", "rgb(0, 0, 0)"],
      borderWidth: [0, 0, 0, 0],
      borderStyle: ["none", "none", "none", "none"],
      outlineColor: "rgb(250, 250, 250)",
      outlineStyle: "none",
      outlineWidth: 0,
      fill: "rgb(0, 0, 0)",
      stroke: "none",
      boxShadow: "none",
      radius: ["0px", "0px", "0px", "0px"],
      fontSize: 13,
      fontWeight: 400,
      letterSpacing: 0,
      textTransform: "none",
      fontFamily: '"Inter Variable", Inter, sans-serif',
      padding: [0, 0, 0, 0],
      gap: [null, null],
      ...over.style,
    },
  };
}

const rules = (s: ElementSample, t = dark): RuleId[] =>
  checkSample(s, t).map((f: Finding) => f.rule);
const border = (css: string) => ({
  borderColor: [css, css, css, css] as const,
  borderWidth: [1, 1, 1, 1] as const,
  borderStyle: ["solid", "solid", "solid", "solid"] as const,
});

describe("colour parsing", () => {
  it("reads every form Chrome serialises", () => {
    expect(parseColour("rgb(250, 250, 250)")).toEqual([250, 250, 250, 1]);
    expect(parseColour("rgba(255, 255, 255, 0.07)")).toEqual([255, 255, 255, 0.07]);
    expect(parseColour("rgb(255 255 255 / 0.12)")).toEqual([255, 255, 255, 0.12]);
    expect(parseColour("color(srgb 1 0 0 / 0.5)")).toEqual([255, 0, 0, 0.5]);
    // Tailwind's `bg-accent/12` computes to oklab; it must round-trip to the accent at a declared 12 %.
    const [L, a, b] = toOklab([139, 92, 246, 1]).map((v) => v.toFixed(4));
    const ok = parseColour(`oklab(${L} ${a} ${b} / 0.12)`);
    expect(ok?.[3]).toBe(0.12);
    expect(matchColour(ok ?? [0, 0, 0, 0], dark).ok).toBe(true); // accent at 10 %
    expect(parseColour("color(display-p3 1 0 0)")).toBeNull();
  });

  it("parses shadows in Chrome's colour-first order and drops Tailwind's empty layers", () => {
    const layers = parseShadow(
      "rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgb(139, 92, 246) 0px 0px 0px 2px, rgba(255, 255, 255, 0.04) 0px 1px 0px 0px inset",
    );
    expect(layers).toHaveLength(2);
    expect(layers?.[1]).toMatchObject({ inset: true, y: 1, rgba: [255, 255, 255, 0.04] });
  });
});

describe("token set", () => {
  it("takes recipe-only values from the DESIGN.md frontmatter", () => {
    const extras = designMdExtras(designMd);
    expect(extras.fontWeights).toEqual([300, 400, 500, 600]);
    expect(extras.radii.map((r) => r.px)).toContain(14);
    expect(extras.mixAlphas).toContain(0.85);
  });

  it("parses every shadow token of both themes", () => {
    expect(dark.shadows).toHaveLength(shadows.dark.elevation.length + 6);
    expect(light.shadows.find((s) => s.name === "field-shadow")?.layers[0]?.rgba).toEqual(
      parseColour(colors.light["line-control"]),
    );
  });
});

describe("rules", () => {
  it("passes a conforming element", () => {
    expect(rules(sample({}))).toEqual([]);
  });

  it("flags colours outside the theme, and accepts declared alpha variants and ramp colours", () => {
    expect(rules(sample({ style: { color: "rgb(255, 0, 0)" } }))).toContain("colour-token");
    expect(rules(sample({ style: { backgroundColor: "rgba(250, 250, 250, 0.85)" } }))).toEqual([]);
    expect(rules(sample({ style: { backgroundColor: "rgba(250, 250, 250, 0.33)" } }))).toContain(
      "colour-token",
    );
    expect(rules(sample({ style: { backgroundColor: "rgb(33, 144, 141)" } }))).toEqual([]);
    // A dark-only value is not a light token.
    expect(rules(sample({ style: { backgroundColor: "rgb(24, 24, 27)" } }), light)).toContain(
      "colour-token",
    );
  });

  it("allows only the three border strengths", () => {
    expect(rules(sample({ style: border("rgba(255, 255, 255, 0.07)") }))).toEqual([]);
    expect(rules(sample({ style: border("rgb(116, 116, 126)") }))).toEqual([]);
    const f = checkSample(sample({ style: border("rgba(255, 255, 255, 0.2)") }), dark);
    expect(f.map((x) => x.rule)).toContain("border-strength");
    expect(f.find((x) => x.rule === "border-strength")?.property).toBe("border-color");
  });

  it("keeps the violet accent to selection, focus and primary roles", () => {
    const tint = { style: { backgroundColor: "rgba(139, 92, 246, 0.16)" } };
    expect(rules(sample(tint))).toContain("accent-role");
    expect(rules(sample({ ...tint, roles: { selected: true } }))).toEqual([]);
    const ring = { style: { boxShadow: "rgb(139, 92, 246) 0px 0px 0px 2px" } };
    expect(rules(sample(ring))).toEqual(["accent-role"]);
    expect(rules(sample({ ...ring, roles: { focus: true } }))).toEqual([]);
  });

  it("exempts only the Logo's brand mark from the accent role", () => {
    const fill = { text: null, rest: { svgShape: true }, style: { fill: "rgb(139, 92, 246)" } };
    expect(rules(sample(fill))).toContain("accent-role");
    expect(rules(sample({ ...fill, roles: { brand: true } }))).toEqual([]);
    // The brand role is not a general colour pass: a non-token colour still fails.
    expect(
      rules(sample({ ...fill, style: { fill: "rgb(255, 0, 0)" }, roles: { brand: true } })),
    ).toContain("colour-token");
  });

  it("lets another product's logo keep its owner's colours, and nothing else", () => {
    const fill = { text: null, rest: { svgShape: true }, style: { fill: "rgb(217, 119, 87)" } };
    expect(rules(sample(fill))).toContain("colour-token");
    expect(rules(sample({ ...fill, roles: { thirdPartyLogo: true } }))).toEqual([]);
    // Owner colours are not an accent pass: violet inside a logo still answers to accent-role.
    const violet = { ...fill, style: { fill: "rgb(139, 92, 246)" } };
    expect(rules(sample({ ...violet, roles: { thirdPartyLogo: true } }))).toContain("accent-role");
  });

  it("lets an invalid field's frame be danger, and nothing else", () => {
    const frame = { style: { boxShadow: "rgb(252, 146, 146) 0px 0px 0px 1px inset" } };
    expect(rules(sample(frame))).toContain("border-strength");
    expect(rules(sample({ ...frame, roles: { invalid: true } }))).toEqual([]);
    const stray = { style: { boxShadow: "rgb(255, 0, 0) 0px 0px 0px 1px inset" } };
    expect(rules(sample({ ...stray, roles: { invalid: true } }))).toContain("border-strength");
  });

  it("keeps green to the Run control", () => {
    const run = { style: { backgroundColor: "rgb(47, 191, 113)" } };
    expect(rules(sample(run))).toContain("green-run");
    expect(rules(sample({ ...run, roles: { run: true } }))).not.toContain("green-run");
    // Light run-fg is plain white, which every theme uses: it never counts as green.
    expect(rules(sample({ style: { color: "rgb(255, 255, 255)" } }), light)).not.toContain(
      "green-run",
    );
  });

  it("holds the 11 px floor, the type scale and the weights", () => {
    expect(rules(sample({ style: { fontSize: 10 } }))).toEqual(["type-floor"]);
    expect(rules(sample({ style: { fontSize: 14 } }))).toEqual(["type-scale"]);
    expect(rules(sample({ style: { fontWeight: 700 } }))).toEqual(["type-weight"]);
    expect(rules(sample({ text: null, style: { fontSize: 9 } }))).toEqual([]);
  });

  it("accepts radius tokens and pills, and only judges boxes that paint", () => {
    const box = { backgroundColor: "rgb(35, 35, 39)" };
    expect(rules(sample({ style: { ...box, radius: ["8px", "8px", "8px", "8px"] } }))).toEqual([]);
    expect(
      rules(sample({ style: { ...box, radius: ["9999px", "9999px", "9999px", "9999px"] } })),
    ).toEqual([]);
    expect(rules(sample({ style: { ...box, radius: ["4px", "4px", "4px", "4px"] } }))).toEqual([
      "radius",
    ]);
    expect(rules(sample({ style: { radius: ["4px", "4px", "4px", "4px"] } }))).toEqual([]);
  });

  it("accepts a length that is a token on screen under a zoomed canvas", () => {
    const port = (scale: number) =>
      sample({
        rest: { scale, width: 6, height: 6 },
        style: {
          backgroundColor: "rgb(35, 35, 39)",
          radius: ["2.36364px", "2.36364px", "2.36364px", "2.36364px"],
        },
      });
    expect(rules(port(0.846))).toEqual([]);
    expect(rules(port(1))).toEqual(["radius"]);
  });

  it("matches shadows to the elevation tokens", () => {
    expect(
      rules(
        sample({
          style: {
            boxShadow:
              "rgba(0, 0, 0, 0.8) 0px 18px 40px -12px, rgba(255, 255, 255, 0.12) 0px 0px 0px 1px",
          },
        }),
      ),
    ).toEqual([]);
    // The retired top highlight is a hairline in no border strength.
    expect(
      rules(sample({ style: { boxShadow: "rgba(255, 255, 255, 0.04) 0px 1px 0px 0px inset" } })),
    ).toEqual(["border-strength"]);
    expect(rules(sample({ style: { boxShadow: "rgba(0, 0, 0, 0.3) 0px 4px 12px 0px" } }))).toEqual([
      "shadow",
    ]);
    // The control shadow plus an accent focus ring is still the control shadow.
    expect(
      rules(
        sample({
          roles: { focus: true },
          style: {
            boxShadow:
              "rgb(139, 92, 246) 0px 0px 0px 2px, rgba(255, 255, 255, 0.07) 0px 0px 0px 1px inset",
          },
        }),
      ),
    ).toEqual([]);
  });

  it("judges a 1px hairline drawn as a shadow as a border, not an elevation", () => {
    const line = (css: string) => sample({ style: { boxShadow: `${css} 0px -1px 0px 0px inset` } });
    expect(rules(line("rgba(255, 255, 255, 0.07)"))).toEqual([]);
    expect(rules(line("rgba(255, 255, 255, 0.2)"))).toEqual(["border-strength"]);
    // A 7 % ring is the `line` hairline, not the float shadow's 6 % ring.
    expect(
      rules(sample({ style: { boxShadow: "rgba(255, 255, 255, 0.07) 0px 0px 0px 1px" } })),
    ).toEqual([]);
  });

  it("keeps padding and gaps on the 4 px grid or the spacing scale", () => {
    expect(rules(sample({ style: { padding: [6, 10, 6, 10], gap: [8, 12] } }))).toEqual([]);
    const f = checkSample(sample({ style: { padding: [5, 0, 0, 0], gap: [null, 7] } }), dark);
    expect(f.map((x) => `${x.property}:${x.nearest}`)).toEqual([
      "padding-top:4px",
      "column-gap:6px",
    ]);
  });

  it("measures text contrast over the composited backdrop", () => {
    const faintOnCard = sample({ style: { color: "rgb(145, 145, 155)" } });
    expect(textContrast(faintOnCard)).toBeGreaterThan(4.5);
    expect(rules(sample({ style: { color: "rgb(82, 82, 91)" } }))).toEqual([
      "colour-token",
      "contrast",
    ]);
    expect(
      rules(sample({ style: { color: "rgb(250, 250, 250)" }, rest: { opacity: 0.2 } })),
    ).toEqual(["contrast"]);
    expect(
      rules(
        sample({
          style: { color: "rgb(250, 250, 250)" },
          rest: { opacity: 0.2 },
          roles: { disabled: true },
        }),
      ),
    ).toEqual([]);
    expect(textContrast(sample({ rest: { backdrop: ["image", "rgb(0, 0, 0)"] } }))).toBeNull();
  });

  it("finds eyebrows: small uppercase or tracked capitals", () => {
    expect(
      rules(sample({ text: "Features", style: { textTransform: "uppercase", fontSize: 11 } })),
    ).toEqual(["eyebrow"]);
    expect(
      rules(sample({ text: "STEP TWO", style: { letterSpacing: 1.1, fontSize: 11 } })),
    ).toEqual(["eyebrow"]);
    expect(rules(sample({ text: "WIP", style: { fontSize: 11 } }))).toEqual([]);
    expect(
      rules(
        sample({ tag: "kbd", text: "F5", style: { textTransform: "uppercase", fontSize: 11 } }),
      ),
    ).toEqual([]);
  });

  it("flags truncated text with no way to read it in full", () => {
    expect(rules(sample({ rest: { truncated: true } }))).toEqual(["truncation"]);
    expect(rules(sample({ rest: { truncated: true, hasFullText: true } }))).toEqual([]);
  });
});

describe("ratchet", () => {
  const result = (rule: RuleId, n: number): ScenarioResult => ({
    key: "s@dark@1280x720",
    id: "s",
    surface: "Toolbar",
    state: "idle",
    theme: "dark",
    viewport: { width: 1280, height: 720 },
    screenshot: null,
    elements: n,
    findings: Array.from({ length: n }, () => ({
      rule,
      property: "color",
      value: "x",
      nearest: "y",
      selector: "a",
      text: null,
    })),
    error: null,
    ms: 0,
  });
  const baseline: Baseline = { scenarios: 1, counts: { ...zeroCounts(), contrast: 3 } };

  it("fails only when a rule's count rises", () => {
    expect(ratchet(buildReport([result("contrast", 3)]).counts, baseline).ok).toBe(true);
    expect(ratchet(buildReport([result("contrast", 2)]).counts, baseline)).toMatchObject({
      ok: true,
      decreased: [{ rule: "contrast", was: 3, now: 2 }],
    });
    expect(ratchet(buildReport([result("contrast", 4)]).counts, baseline).ok).toBe(false);
    expect(ratchet(buildReport([result("eyebrow", 1)]).counts, baseline).ok).toBe(false);
  });

  it("groups offenders across scenarios, most frequent first", () => {
    const report = buildReport([
      result("contrast", 3),
      { ...result("eyebrow", 1), key: "t@light@1280x720" },
    ]);
    expect(report.offenders[0]).toMatchObject({ rule: "contrast", count: 3, scenarios: 1 });
  });
});
