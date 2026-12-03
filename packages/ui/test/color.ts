/**
 * Colour maths for the token tests: WCAG 2 contrast with alpha compositing, Machado 2009
 * colour-vision simulation (full severity, linear sRGB) and OKLab distance.
 */

export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];
export type Vision = "normal" | "protan" | "deutan" | "tritan";

/** Parses `#rrggbb` or `rgb(r g b / a)`. Throws on anything else so a new format can't slip by. */
export function parseColor(css: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(css);
  if (hex?.[1]) {
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(css);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] ? Number(rgb[4]) : 1];
  throw new Error(`unsupported colour: ${css}`);
}

/** Paints `top` over each backdrop in order (bottom first) and returns the opaque result. */
export function composite(...layers: readonly string[]): Rgb {
  let out: Rgb = [0, 0, 0];
  for (const css of layers) {
    const [r, g, b, a] = parseColor(css);
    out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)];
  }
  return out;
}

const toLinear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export function luminance([r, g, b]: Rgb): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const MACHADO: Record<Exclude<Vision, "normal">, readonly (readonly number[])[]> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

function oklab(lin: readonly number[]): [number, number, number] {
  const [r = 0, g = 0, b = 0] = lin.map((v) => Math.min(1, Math.max(0, v)));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function simulate(rgb: Rgb, vision: Vision): number[] {
  const lin = rgb.map(toLinear);
  if (vision === "normal") return lin;
  return MACHADO[vision].map((row) => row.reduce((sum, k, i) => sum + k * (lin[i] ?? 0), 0));
}

/** Perceptual distance (OKLab ΔE × 100) as seen with the given colour vision. */
export function deltaE(a: Rgb, b: Rgb, vision: Vision = "normal"): number {
  const [l1, a1, b1] = oklab(simulate(a, vision));
  const [l2, a2, b2] = oklab(simulate(b, vision));
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2) * 100;
}

/** OKLCH hue in degrees, or null for a near-neutral colour (chroma < 0.03). */
export function hue(rgb: Rgb): number | null {
  const [, a, b] = oklab(rgb.map(toLinear));
  if (Math.hypot(a, b) < 0.03) return null;
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}
