export { formatClock, formatDuration } from "../data/mock/mock-sim.ts";

type Sign = "negative" | "exceptZero";
const nf = new Map<string, Intl.NumberFormat>();

/**
 * Intl decides the sign from the rounded value, so a number that rounds to zero is never signed
 * ("−0.0" cannot be printed). Intl writes a hyphen-minus; this UI uses the true minus (U+2212).
 */
function format(n: number, decimals: number, sign: Sign): string {
  const key = `${decimals}${sign}`;
  let f = nf.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      signDisplay: sign,
    });
    nf.set(key, f);
  }
  return f.format(n).replace("-", "\u2212");
}

export function fmt(n: number | null | undefined, decimals = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return format(n, decimals, "negative");
}

/** A value as typed: up to `decimals` places, no padding zeros ("168", "2.5"). */
export function trimmed(n: number, decimals = 2): string {
  return String(Number(n.toFixed(decimals))).replace("-", "\u2212");
}

/** A difference: "+" or "−" unless it rounds to zero. */
export function fmtSigned(n: number, decimals = 1): string {
  if (!Number.isFinite(n)) return "—";
  return format(n, decimals, "exceptZero");
}

export function pct(n: number, decimals = 0): string {
  return `${fmt(n * 100, decimals)}%`;
}
