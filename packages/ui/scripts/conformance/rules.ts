/**
 * Design conformance rules (docs/DESIGN.md). Each rule is a pure function from one element's
 * computed styles to the ways it departs from the token set, so it can be unit-tested without a
 * browser and the scanner only has to collect samples.
 */
import { contrast, distance, formatRgba, over, parseColour, type Rgba, sameRgb } from "./colour.ts";
import type { ElementSample } from "./sample.ts";
import { type NamedColour, parseShadow, type ShadowLayer, type TokenSet } from "./token-set.ts";

export const RULE_IDS = [
  "colour-token",
  "border-strength",
  "accent-role",
  "green-run",
  "type-floor",
  "type-scale",
  "type-weight",
  "radius",
  "shadow",
  "spacing-grid",
  "contrast",
  "eyebrow",
  "truncation",
] as const;
export type RuleId = (typeof RULE_IDS)[number];

export interface Finding {
  readonly rule: RuleId;
  readonly property: string;
  readonly value: string;
  /** The closest allowed value, e.g. `text-muted` or `12px`. */
  readonly nearest: string;
}

type Rule = (s: ElementSample, t: TokenSet) => Finding[];

/** Chrome stores alpha in 1/255 steps (≈ 0.004), so 7 % and 6 % stay distinct. */
const ALPHA_TOL = 0.006;
const RAMP_TOL = 0.02;

/** The token a colour is, or why it is none. */
export function matchColour(
  c: Rgba,
  t: TokenSet,
): { ok: true; name: string } | { ok: false; nearest: string } {
  for (const tok of t.colours)
    if (sameRgb(c, tok.rgba) && Math.abs(c[3] - tok.rgba[3]) <= ALPHA_TOL)
      return { ok: true, name: tok.name };
  const alpha = t.alphas.find((a) => Math.abs(a - c[3]) <= ALPHA_TOL);
  if (alpha !== undefined)
    for (const tok of t.colours)
      if (tok.rgba[3] === 1 && sameRgb(c, tok.rgba))
        return { ok: true, name: `${tok.name}/${alpha}` };
  if (c[3] === 1 || alpha !== undefined) {
    const opaque: Rgba = [c[0], c[1], c[2], 1];
    if (t.ramp.some((r) => distance(opaque, r) <= RAMP_TOL)) return { ok: true, name: "ramp" };
  }
  return { ok: false, nearest: nearestColour(c, t.colours) };
}

function nearestColour(c: Rgba, list: readonly NamedColour[]): string {
  let best = { name: "", d: Number.POSITIVE_INFINITY };
  for (const tok of list) {
    const d = distance(c, tok.rgba);
    if (d < best.d) best = { name: tok.name, d };
  }
  return best.name;
}

const nearestNumber = (v: number, xs: readonly number[]) =>
  xs.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), xs[0] ?? 0);

/** Colours this element paints, by CSS property (only properties that actually paint). */
export function paintedColours(
  s: ElementSample,
): { property: string; rgba: Rgba | null; css: string }[] {
  const out: { property: string; rgba: Rgba | null; css: string }[] = [];
  const add = (property: string, css: string) => {
    const rgba = parseColour(css);
    if (rgba && rgba[3] === 0) return;
    out.push({ property, rgba, css });
  };
  add("background-color", s.style.backgroundColor);
  if (s.text !== null) add("color", s.placeholder ? s.style.placeholderColor : s.style.color);
  if (s.svgShape) {
    if (s.style.fill !== "none" && !s.style.fill.startsWith("url(")) add("fill", s.style.fill);
    if (s.style.stroke !== "none" && !s.style.stroke.startsWith("url("))
      add("stroke", s.style.stroke);
  }
  if (s.style.outlineStyle !== "none" && s.style.outlineWidth > 0)
    add("outline-color", s.style.outlineColor);
  return out;
}

const SIDES = ["top", "right", "bottom", "left"] as const;

/** Borders that paint: width > 0, a visible style and a non-transparent colour, deduplicated. */
export function paintedBorders(
  s: ElementSample,
): { property: string; rgba: Rgba | null; css: string }[] {
  const sides = SIDES.flatMap((side, i) => {
    const css = s.style.borderColor[i] ?? "";
    const style = s.style.borderStyle[i] ?? "none";
    if ((s.style.borderWidth[i] ?? 0) <= 0 || style === "none" || style === "hidden") return [];
    const rgba = parseColour(css);
    if (rgba && rgba[3] === 0) return [];
    return [{ side, rgba, css }];
  });
  if (sides.length === 4 && sides.every((x) => x.css === sides[0]?.css))
    return [{ property: "border-color", rgba: sides[0]?.rgba ?? null, css: sides[0]?.css ?? "" }];
  return sides.map((x) => ({ property: `border-${x.side}-color`, rgba: x.rgba, css: x.css }));
}

const isAccent = (c: Rgba, t: TokenSet) => t.accent.some((a) => sameRgb(c, a.rgba));
const isDanger = (c: Rgba, t: TokenSet) =>
  t.colours.some((x) => x.name === "danger" && sameRgb(c, x.rgba));

/** Run tokens that no other token shares (light `run-fg` is plain white, which is everywhere). */
const runOnly = (t: TokenSet) =>
  t.run.filter((r) => !t.colours.some((c) => !t.run.includes(c) && sameRgb(c.rgba, r.rgba)));
const isRun = (c: Rgba, t: TokenSet) => runOnly(t).some((r) => sameRgb(c, r.rgba));

const colourToken: Rule = (s, t) =>
  (s.roles.thirdPartyLogo ? [] : paintedColours(s)).flatMap(({ property, rgba, css }) => {
    if (!rgba)
      return [{ rule: "colour-token" as const, property, value: css, nearest: "unparsed" }];
    const m = matchColour(rgba, t);
    return m.ok
      ? []
      : [{ rule: "colour-token" as const, property, value: formatRgba(rgba), nearest: m.nearest }];
  });

/** Hairline shadow layers that are not part of a shadow token, as borders. */
function hairlineBorders(
  s: ElementSample,
  t: TokenSet,
): { property: string; rgba: Rgba; css: string }[] {
  return (parseShadow(s.style.boxShadow) ?? [])
    .filter((l) => isLooseHairline(l, t) && !isAccent(l.rgba, t))
    .map((l) => ({ property: "box-shadow (hairline)", rgba: l.rgba, css: "" }));
}

const borderStrength: Rule = (s, t) =>
  [...paintedBorders(s), ...hairlineBorders(s, t)].flatMap(({ property, rgba, css }) => {
    if (!rgba)
      return [{ rule: "border-strength" as const, property, value: css, nearest: "unparsed" }];
    const ok =
      t.borders.some((b) => sameRgb(rgba, b.rgba) && Math.abs(rgba[3] - b.rgba[3]) <= ALPHA_TOL) ||
      isAccent(rgba, t) ||
      (s.roles.invalid && isDanger(rgba, t) && rgba[3] === 1);
    return ok
      ? []
      : [
          {
            rule: "border-strength" as const,
            property,
            value: formatRgba(rgba),
            nearest: nearestColour(rgba, t.borders),
          },
        ];
  });

/** Every colour the element paints, including borders and shadow layers. */
function allColours(s: ElementSample): { property: string; rgba: Rgba }[] {
  const layers = parseShadow(s.style.boxShadow) ?? [];
  return [
    ...paintedColours(s),
    ...paintedBorders(s),
    ...layers.map((l) => ({ property: "box-shadow", rgba: l.rgba, css: "" })),
  ].flatMap((x) => (x.rgba ? [{ property: x.property, rgba: x.rgba }] : []));
}

const accentRole: Rule = (s, t) => {
  if (s.roles.selected || s.roles.focus || s.roles.primary || s.roles.brand) return [];
  const seen = new Set<string>();
  return allColours(s).flatMap(({ property, rgba }) => {
    if (!isAccent(rgba, t) || seen.has(property)) return [];
    seen.add(property);
    return [
      {
        rule: "accent-role" as const,
        property,
        value: formatRgba(rgba),
        nearest: "selected | focus-visible | data-primary",
      },
    ];
  });
};

const greenRun: Rule = (s, t) => {
  if (s.roles.run) return [];
  const seen = new Set<string>();
  return allColours(s).flatMap(({ property, rgba }) => {
    if (!isRun(rgba, t) || seen.has(property)) return [];
    seen.add(property);
    return [
      {
        rule: "green-run" as const,
        property,
        value: formatRgba(rgba),
        nearest: "Run control only",
      },
    ];
  });
};

const typography: Rule = (s, t) => {
  if (s.text === null) return [];
  const out: Finding[] = [];
  const size = s.style.fontSize;
  if (size < 11)
    out.push({ rule: "type-floor", property: "font-size", value: `${size}px`, nearest: "11px" });
  else if (
    !t.fontSizes.some((f) => Math.abs(f - size) < 0.05 || Math.abs(f - size * s.scale) < 0.05)
  )
    out.push({
      rule: "type-scale",
      property: "font-size",
      value: `${size}px`,
      nearest: `${nearestNumber(size, t.fontSizes)}px`,
    });
  if (!t.fontWeights.includes(s.style.fontWeight))
    out.push({
      rule: "type-weight",
      property: "font-weight",
      value: String(s.style.fontWeight),
      nearest: String(nearestNumber(s.style.fontWeight, t.fontWeights)),
    });
  return out;
};

/** True when the element paints a box a radius would show on. */
const paintsBox = (s: ElementSample) => {
  const bg = parseColour(s.style.backgroundColor);
  return (
    (bg !== null && bg[3] > 0) ||
    paintedBorders(s).length > 0 ||
    (parseShadow(s.style.boxShadow)?.length ?? 0) > 0
  );
};

const radius: Rule = (s, t) => {
  if (!paintsBox(s)) return [];
  const half = Math.min(s.width, s.height) / 2;
  const bad = new Set<string>();
  for (const r of s.style.radius) {
    const first = r.split(" ")[0] ?? "0px";
    if (first.endsWith("%")) {
      if (Number.parseFloat(first) !== 50) bad.add(first);
      continue;
    }
    const px = Number.parseFloat(first);
    if (px === 0 || px >= half - 0.5) continue;
    const onScreen = px * s.scale;
    if (!t.radii.some((x) => Math.abs(x.px - px) < 0.05 || Math.abs(x.px - onScreen) < 0.05))
      bad.add(`${px}px`);
  }
  const allowed = t.radii.map((x) => x.px).filter((px) => px < 9999);
  return [...bad].map((value) => ({
    rule: "radius" as const,
    property: "border-radius",
    value,
    nearest: value.endsWith("%") ? "50%" : `${nearestNumber(Number.parseFloat(value), allowed)}px`,
  }));
};

const sameLayer = (a: ShadowLayer, b: ShadowLayer) =>
  a.inset === b.inset &&
  Math.abs(a.x - b.x) < 0.05 &&
  Math.abs(a.y - b.y) < 0.05 &&
  Math.abs(a.blur - b.blur) < 0.05 &&
  Math.abs(a.spread - b.spread) < 0.05 &&
  sameRgb(a.rgba, b.rgba) &&
  Math.abs(a.rgba[3] - b.rgba[3]) <= ALPHA_TOL;

const ringOnly = (l: ShadowLayer) => l.x === 0 && l.y === 0 && l.blur === 0 && l.spread > 0;

/**
 * Layers left once an accent focus or selection ring (a pure spread layer in the accent) is set
 * aside; accent-role decides whether the ring was allowed.
 */
export function shadowBody(layers: readonly ShadowLayer[], t: TokenSet): ShadowLayer[] {
  return layers.filter((l) => !(ringOnly(l) && isAccent(l.rgba, t)));
}

/**
 * A 1px line drawn with box-shadow instead of a border (`inset 0 -1px 0 line`, `0 0 0 1px
 * line-strong`): judged as a border, by border-strength, not as elevation.
 */
export const isHairline = (l: ShadowLayer) =>
  l.blur === 0 &&
  ((l.spread === 1 && l.x === 0 && l.y === 0) ||
    (l.spread === 0 && Math.abs(l.x) + Math.abs(l.y) === 1));

/** A hairline layer that is not part of any shadow token (a token's own top highlight is not a line). */
const isLooseHairline = (l: ShadowLayer, t: TokenSet) =>
  isHairline(l) && !t.shadows.some((sh) => sh.layers.some((x) => sameLayer(x, l)));

/** A hairline in one of the three border strengths is a line wherever it appears, token or not. */
const isBorderLine = (l: ShadowLayer, t: TokenSet) =>
  isHairline(l) &&
  t.borders.some((b) => sameRgb(l.rgba, b.rgba) && Math.abs(l.rgba[3] - b.rgba[3]) <= ALPHA_TOL);

const shadow: Rule = (s, t) => {
  const parsed = parseShadow(s.style.boxShadow);
  if (!parsed)
    return [
      { rule: "shadow", property: "box-shadow", value: s.style.boxShadow, nearest: "unparsed" },
    ];
  const withLines = shadowBody(parsed, t);
  const matches = (layers: readonly ShadowLayer[], body: readonly ShadowLayer[]) =>
    layers.length === body.length && body.every((b) => layers.some((l) => sameLayer(l, b)));
  if (withLines.length === 0 || t.shadows.some((sh) => matches(sh.layers, withLines))) return [];
  const body = withLines.filter((l) => !isLooseHairline(l, t) && !isBorderLine(l, t));
  if (body.length === 0 || t.shadows.some((sh) => matches(sh.layers, body))) return [];
  let best = { name: "none", score: -1 };
  for (const sh of t.shadows) {
    const shared = body.filter((b) => sh.layers.some((l) => sameLayer(l, b))).length;
    const score = shared / (body.length + sh.layers.length - shared);
    if (score > best.score) best = { name: sh.name, score };
  }
  return [{ rule: "shadow", property: "box-shadow", value: s.style.boxShadow, nearest: best.name }];
};

const onGrid = (v: number, t: TokenSet) =>
  v === 0 ||
  t.spacing.some((x) => Math.abs(x - v) < 0.05) ||
  Math.abs(v / 4 - Math.round(v / 4)) < 0.0125;

const spacing: Rule = (s, t) => {
  const out: Finding[] = [];
  const grid = [...new Set([...t.spacing, ...Array.from({ length: 25 }, (_, i) => i * 4)])].sort(
    (a, b) => a - b,
  );
  const check = (property: string, v: number | null) => {
    if (v === null || onGrid(v, t) || onGrid(Math.round(v * s.scale * 100) / 100, t)) return;
    out.push({
      rule: "spacing-grid",
      property,
      value: `${v}px`,
      nearest: `${nearestNumber(v, grid)}px`,
    });
  };
  SIDES.forEach((side, i) => {
    check(`padding-${side}`, s.style.padding[i] ?? 0);
  });
  check("row-gap", s.style.gap[0]);
  check("column-gap", s.style.gap[1]);
  return out;
};

/** WCAG 2 large text: 24 px, or 18.66 px bold. */
const isLarge = (s: ElementSample) =>
  s.style.fontSize >= 24 || (s.style.fontSize >= 18.66 && s.style.fontWeight >= 700);

/**
 * Composites the backdrop layers (element outward) down to the first opaque one. Null when an
 * image sits in between or a layer cannot be parsed.
 */
export function backdropColour(layers: readonly string[]): Rgba | null {
  const stack: Rgba[] = [];
  for (const css of layers) {
    if (css === "image") return null;
    const c = parseColour(css);
    if (!c) return null;
    if (c[3] === 0) continue;
    stack.push(c);
    if (c[3] >= 1) break;
  }
  let out: Rgba = [255, 255, 255, 1];
  for (const c of stack.reverse()) out = over(c, out);
  return out;
}

/** The text's contrast against what is behind it, or null when it cannot be judged. */
export function textContrast(s: ElementSample): number | null {
  if (s.text === null) return null;
  const fg = parseColour(s.placeholder ? s.style.placeholderColor : s.style.color);
  const bg = backdropColour(s.backdrop);
  if (!fg || !bg) return null;
  const painted = over([fg[0], fg[1], fg[2], fg[3] * s.opacity], bg);
  return contrast(painted, bg);
}

const contrastRule: Rule = (s) => {
  if (s.roles.disabled || s.svgShape) return [];
  const ratio = textContrast(s);
  if (ratio === null) return [];
  const need = isLarge(s) ? 3 : 4.5;
  return ratio + 0.005 < need
    ? [
        {
          rule: "contrast",
          property: "color",
          value: `${ratio.toFixed(2)}:1`,
          nearest: `${need}:1`,
        },
      ]
    : [];
};

const MONO = /mono/i;

const eyebrow: Rule = (s) => {
  if (s.text === null || s.tag === "kbd" || MONO.test(s.style.fontFamily) || s.style.fontSize > 13)
    return [];
  const letters = s.text.replace(/[^A-Za-z]/g, "");
  const transformed = s.style.textTransform === "uppercase";
  const capsText = letters.length >= 4 && letters === letters.toUpperCase();
  const spaced = s.style.letterSpacing / s.style.fontSize >= 0.02;
  if (transformed || (capsText && spaced))
    return [
      {
        rule: "eyebrow",
        property: transformed ? "text-transform" : "letter-spacing",
        value: transformed ? "uppercase" : `${s.style.letterSpacing}px`,
        nearest: "sentence case, no tracking",
      },
    ];
  return [];
};

const truncation: Rule = (s) =>
  s.truncated && !s.hasFullText
    ? [
        {
          rule: "truncation",
          property: "text-overflow",
          value: "clipped",
          nearest: "title or tooltip with the full text",
        },
      ]
    : [];

const RULES: readonly Rule[] = [
  colourToken,
  borderStrength,
  accentRole,
  greenRun,
  typography,
  radius,
  shadow,
  spacing,
  contrastRule,
  eyebrow,
  truncation,
];

/** Every finding for one element. */
export function checkSample(s: ElementSample, t: TokenSet): Finding[] {
  return RULES.flatMap((rule) => rule(s, t));
}
