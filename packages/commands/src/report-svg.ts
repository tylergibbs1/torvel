// Drawing primitives of the HTML report's inline SVG: no script, no remote resource, the same
// markup in every browser and in the goldens (packages/commands/test/report-golden.test.ts).
// Colours are the light theme's chart tokens (docs/DESIGN.md, series-1…8 and text-faint), each
// series with its own dash so no line is told apart by colour alone.

export const SERIES = ["#52525B", "#4D7C0F", "#A21CAF", "#0B0B0D", "#B080A8", "#47055B"] as const;
export const DASH = ["", "6 3", "2 3", "8 3 2 3", "1 2", "10 4"] as const;
const AXIS = "#62626C";
const GRID = "#E9E9EC";

export const colourOf = (i: number) => SERIES[i % SERIES.length] as string;
export const dashOf = (i: number) => {
  const d = DASH[i % DASH.length];
  return d ? ` stroke-dasharray="${d}"` : "";
};

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

/** Four significant digits, no exponent below a million; the minus sign is U+2212. */
export function num(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const text = Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(4)));
  return text.replace("-", "−");
}

/** Coordinates in SVG to one decimal, so the markup is short and stable. */
export const at = (n: number) => String(Math.round(n * 10) / 10);

export interface Frame {
  readonly w: number;
  readonly h: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export const frame = (w: number): Frame => ({
  w,
  h: 200,
  left: 48,
  right: 12,
  top: 10,
  bottom: 28,
});

/** Round axis ticks covering [lo, hi]: 1, 2 or 5 times a power of ten apart. */
function ticks(lo: number, hi: number, most = 5): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / most;
  // The power of ten at or below raw, by multiplying only (exact in every runtime).
  let pow = 1;
  while (pow * 10 <= raw) pow *= 10;
  while (pow > raw) pow /= 10;
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step)
    out.push(Number(v.toPrecision(12)));
  return out;
}

export interface Scale {
  readonly ticks: readonly number[];
  at(v: number): number;
}

export function scale(lo: number, hi: number, from: number, to: number): Scale {
  const t = ticks(lo, hi);
  const a = Math.min(lo, t[0] ?? lo);
  const b = Math.max(hi, t.at(-1) ?? hi);
  const span = b - a || 1;
  return { ticks: t, at: (v) => from + ((v - a) / span) * (to - from) };
}

/** A fixed range: ticks inside it only, and values outside it drawn at its edge. */
export function fixedScale(lo: number, hi: number, from: number, to: number): Scale {
  const t = ticks(lo, hi).filter((v) => v >= lo && v <= hi);
  const span = hi - lo || 1;
  const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
  return { ticks: t, at: (v) => from + ((clamp(v) - lo) / span) * (to - from) };
}

/** Grid, tick labels, the x axis line and its title; a y title sits above the axis. */
export function axes(f: Frame, x: Scale, y: Scale, xTitle: string, yTitle?: string): string {
  const parts: string[] = [];
  for (const v of y.ticks) {
    const py = y.at(v);
    parts.push(
      `<line x1="${f.left}" x2="${f.w - f.right}" y1="${at(py)}" y2="${at(py)}" stroke="${GRID}"/>`,
      `<text x="${f.left - 6}" y="${at(py + 4)}" text-anchor="end">${num(v)}</text>`,
    );
  }
  for (const v of x.ticks) {
    parts.push(
      `<text x="${at(x.at(v))}" y="${f.h - f.bottom + 16}" text-anchor="middle">${num(v)}</text>`,
    );
  }
  parts.push(
    `<line x1="${f.left}" x2="${f.w - f.right}" y1="${f.h - f.bottom}" y2="${f.h - f.bottom}" stroke="${AXIS}"/>`,
    `<text x="${f.w - f.right}" y="${f.h - 2}" text-anchor="end">${esc(xTitle)}</text>`,
  );
  if (yTitle !== undefined)
    parts.push(`<text x="${f.left}" y="${f.top - 2}">${esc(yTitle)}</text>`);
  return parts.join("");
}

export const svg = (f: Frame, label: string, body: string) =>
  `<svg viewBox="0 0 ${f.w} ${f.h}" role="img" aria-label="${esc(label)}">${body}</svg>`;

export const note = (text: string) => `<p class="cap">${esc(text)}</p>`;

/** A swatch per series: its colour and its dash, then its name. */
export function legend(names: readonly string[]): string {
  const items = names.map(
    (name, i) =>
      `<span><svg viewBox="0 0 24 8" class="sw" aria-hidden="true"><line x1="0" x2="24" y1="4" y2="4" stroke="${colourOf(i)}" stroke-width="2"${dashOf(i)}/></svg>${esc(name)}</span>`,
  );
  return `<div class="legend">${items.join("")}</div>`;
}

export const hours = (s: number) => s / 3600;

export function unitSeconds(unit: "ms" | "s" | "min" | "h"): number {
  return { ms: 0.001, s: 1, min: 60, h: 3600 }[unit];
}
