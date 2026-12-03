export { formatClock, formatDuration } from "../data/mock/mock-sim.ts";

const nf = new Map<number, Intl.NumberFormat>();
export function fmt(n: number | null | undefined, decimals = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  let f = nf.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    nf.set(decimals, f);
  }
  // Intl writes a hyphen-minus; numbers in this UI use the true minus sign (U+2212).
  return f.format(n).replace("-", "\u2212");
}

export function fmtSigned(n: number, decimals = 1): string {
  const s = fmt(Math.abs(n), decimals);
  return n > 0 ? `+${s}` : n < 0 ? `−${s}` : s;
}

export function pct(n: number, decimals = 0): string {
  return `${fmt(n * 100, decimals)}%`;
}
