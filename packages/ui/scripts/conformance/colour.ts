/**
 * Colour maths for the conformance scanner: parses every form Chrome returns from
 * getComputedStyle (rgb/rgba, color(srgb …), oklab, oklch, hex for tokens) into one RGBA shape,
 * composites translucent layers and measures WCAG 2 contrast and OKLab distance.
 */

/** Channels 0–255 (not rounded), alpha 0–1. */
export type Rgba = readonly [number, number, number, number];

const clamp255 = (v: number) => Math.min(255, Math.max(0, v));
const toLinear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((v) => clamp255(toGamma(Math.max(0, v)) * 255)) as [number, number, number];
}

/** A number that may be written as a percentage of `scale`. */
const num = (s: string, scale = 1) =>
  s.endsWith("%") ? (Number.parseFloat(s) / 100) * scale : Number(s);

/** Splits `fn(a b c / d)` or `fn(a, b, c, d)` into its arguments. */
function args(body: string): string[] {
  return body
    .replace(/[,/]/g, " ")
    .split(/\s+/)
    .filter((p) => p.length > 0);
}

/**
 * Parses a CSS colour as Chrome serialises computed values, plus `#rrggbb`/`#rgb` and
 * `rgb(r g b / a)` as tokens.ts writes them. Returns null for anything else (named colours other
 * than `transparent`, display-p3, keywords), so a new format is reported instead of guessed.
 */
export function parseColour(css: string): Rgba | null {
  const s = css.trim().toLowerCase();
  if (s === "transparent") return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hex?.[1]) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^([a-z-]+)\((.*)\)$/.exec(s);
  if (!fn?.[1] || fn[2] === undefined) return null;
  const name = fn[1];
  const parts = args(fn[2]);
  if (name === "rgb" || name === "rgba") {
    const [r, g, b, a] = parts;
    if (r === undefined || g === undefined || b === undefined) return null;
    return [num(r, 255), num(g, 255), num(b, 255), a === undefined ? 1 : num(a)];
  }
  if (name === "color") {
    const [space, r, g, b, a] = parts;
    if (r === undefined || g === undefined || b === undefined) return null;
    const alpha = a === undefined ? 1 : num(a);
    if (space === "srgb") return [num(r) * 255, num(g) * 255, num(b) * 255, alpha];
    if (space === "srgb-linear")
      return [toGamma(num(r)) * 255, toGamma(num(g)) * 255, toGamma(num(b)) * 255, alpha];
    return null;
  }
  if (name === "oklab" || name === "oklch") {
    const [l, x, y, a] = parts;
    if (l === undefined || x === undefined || y === undefined) return null;
    const L = num(l);
    const alpha = a === undefined ? 1 : num(a);
    if (name === "oklab") return [...oklabToRgb(L, num(x, 0.4), num(y, 0.4)), alpha];
    const C = num(x, 0.4);
    const h = (Number.parseFloat(y) * Math.PI) / 180;
    return [...oklabToRgb(L, C * Math.cos(h), C * Math.sin(h)), alpha];
  }
  return null;
}

/** Paints `top` over an opaque `bottom`. */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [
    top[0] * a + bottom[0] * (1 - a),
    top[1] * a + bottom[1] * (1 - a),
    top[2] * a + bottom[2] * (1 - a),
    1,
  ];
}

export function luminance([r, g, b]: Rgba): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** WCAG 2 contrast ratio of two opaque colours. */
export function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export function toOklab([r, g, b]: Rgba): [number, number, number] {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab distance of the colours, plus their alpha difference (so 7 % white ≠ 12 % white). */
export function distance(a: Rgba, b: Rgba): number {
  const [x, y] = [toOklab(a), toOklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2], a[3] - b[3]);
}

/** True when the RGB channels agree within `tol` (computed values round to 8-bit or less). */
export const sameRgb = (a: Rgba, b: Rgba, tol = 2) =>
  Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs(a[2] - b[2]) <= tol;

export const formatRgba = ([r, g, b, a]: Rgba): string => {
  const ch = (v: number) => Math.round(v);
  return a >= 0.999
    ? `rgb(${ch(r)} ${ch(g)} ${ch(b)})`
    : `rgb(${ch(r)} ${ch(g)} ${ch(b)} / ${Number(a.toFixed(3))})`;
};
