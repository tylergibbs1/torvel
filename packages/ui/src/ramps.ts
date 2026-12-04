/**
 * Analysis colour ramps: the only colours that encode data values (utilization, WIP, flow,
 * constraint share, scenario differences). Interpolated in OKLab so equal steps in value look
 * like equal steps in colour.
 *
 * - `sequential`: viridis from 25 % (indigo-blue → green → yellow). Lightness rises
 *   monotonically, so it still reads as an order in greyscale and under every common colour
 *   vision deficiency.
 * - `diverging`: blue ↔ neutral grey ↔ orange, the colour-vision-safe pair. Lightness is
 *   symmetric about the neutral middle, which sits near clay so "no difference" looks untinted.
 *
 * Neither ramp contains the violet accent; tests hold both to that and to the CVD checks.
 */
export type RampKind = "sequential" | "diverging";

export const RAMPS: Readonly<Record<RampKind, readonly string[]>> = {
  sequential: ["#3b528b", "#2c728e", "#21908d", "#27ad81", "#5cc863", "#aadc32", "#fde725"],
  diverging: ["#1d5ea8", "#4a8bcf", "#93bce0", "#c8c8c6", "#f0b27a", "#dd7a2a", "#a8520e"],
};

export interface Oklab {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** `#rrggbb` → linear sRGB channels 0…1. */
export function linearRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [
    toLinear(((n >> 16) & 255) / 255),
    toLinear(((n >> 8) & 255) / 255),
    toLinear((n & 255) / 255),
  ];
}

function fromLinear([r, g, b]: readonly [number, number, number]): string {
  const ch = (v: number) =>
    Math.round(Math.min(1, Math.max(0, toGamma(v))) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

export function rgbToOklab([r, g, b]: readonly [number, number, number]): Oklab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

function oklabToRgb({ L, a, b }: Oklab): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export const oklab = (hex: string): Oklab => rgbToOklab(linearRgb(hex));

/** Euclidean distance in OKLab (≈ 0.02 is a just-noticeable difference). */
export function deltaE(x: Oklab, y: Oklab): number {
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}

/** The colour at `t` (0…1, clamped) along a ramp, interpolated in OKLab. */
export function sampleRamp(kind: RampKind, t: number): string {
  const stops = RAMPS[kind];
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const k = x - i;
  const a = oklab(stops[i] as string);
  const b = oklab(stops[i + 1] as string);
  return fromLinear(
    oklabToRgb({ L: a.L + (b.L - a.L) * k, a: a.a + (b.a - a.a) * k, b: a.b + (b.b - a.b) * k }),
  );
}

/** Colour vision deficiencies simulated by `simulateCvd` (Machado et al. 2009, severity 1). */
export type Cvd = "protan" | "deutan" | "tritan";

const CVD: Readonly<Record<Cvd, readonly number[]>> = {
  protan: [
    0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998,
  ],
  deutan: [
    0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881,
  ],
  tritan: [
    1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039,
  ],
};

/** How `hex` looks to someone with full `cvd`, as OKLab. */
export function simulateCvd(hex: string, cvd: Cvd): Oklab {
  const [r, g, b] = linearRgb(hex);
  const m = CVD[cvd];
  const at = (i: number) => m[i] as number;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return rgbToOklab([
    clamp(at(0) * r + at(1) * g + at(2) * b),
    clamp(at(3) * r + at(4) * g + at(5) * b),
    clamp(at(6) * r + at(7) * g + at(8) * b),
  ]);
}

/** A CSS gradient through a ramp, for legends. */
export function rampGradient(kind: RampKind, direction = "to right"): string {
  const n = 12;
  const stops = Array.from({ length: n + 1 }, (_, i) => sampleRamp(kind, i / n));
  return `linear-gradient(${direction}, ${stops.join(", ")})`;
}

/**
 * Opacity at which a ramp colour tints a table cell that holds body text. Low enough that `text`
 * keeps 4.5:1 over the tint on every card surface in both themes (ramps.test.ts measures it).
 */
export const CELL_TINT_ALPHA = 0.3;

/** A ramp colour as a translucent cell tint, for `background`. */
export const cellTint = (hex: string): string =>
  `color-mix(in srgb, ${hex} ${Math.round(CELL_TINT_ALPHA * 100)}%, transparent)`;

/**
 * Where a judged paired difference sits on the diverging ramp. Better is always the blue end and
 * worse the orange end, whichever way the objective points; `strength` (0…1) is the difference's
 * size relative to the largest in view. Neutral (0.5) is reserved for "not significant", so a
 * judged difference always moves at least a third of the way out.
 */
export function verdictRampPosition(verdict: "better" | "worse", strength: number): number {
  const s = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0));
  const reach = 0.35 + 0.65 * s;
  return verdict === "better" ? 0.5 - reach / 2 : 0.5 + reach / 2;
}

/** Black and white ink for labels painted on a full-strength ramp colour. */
export const RAMP_INK = { dark: "#000000", light: "#ffffff" } as const;

const relLuminance = (hex: string) => {
  const [r, g, b] = linearRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** The ink (near-black or near-white) with the higher contrast on `hex`. */
export function inkOn(hex: string): string {
  const l = relLuminance(hex);
  const vsDark = (l + 0.05) / (relLuminance(RAMP_INK.dark) + 0.05);
  const vsLight = (relLuminance(RAMP_INK.light) + 0.05) / (l + 0.05);
  return vsDark >= vsLight ? RAMP_INK.dark : RAMP_INK.light;
}

/**
 * The hatch that marks an infeasible or empty heatmap tile: 2 px `line-control` stripes every
 * 6 px over `surface-2`. The texture, not a hue, carries the meaning, so it holds under every
 * colour-vision type; the stripe keeps 3:1 against its base (ramps.test.ts).
 */
export const HATCH = { stripe: "line-control", base: "surface-2" } as const;

/** CSS background for a hatched tile. */
export const hatchBackground = (): string =>
  `repeating-linear-gradient(135deg, var(--${HATCH.stripe}) 0 2px, transparent 2px 6px), var(--${HATCH.base})`;
