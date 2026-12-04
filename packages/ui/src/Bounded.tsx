import type { ReactNode } from "react";
import { clamp, type NumericCodec, NumericInput, parseNumber, roundStep } from "./Input.tsx";

/** A value that is either unlimited or capped at a number. The only shape a limit can take. */
export type Bounded = { kind: "unbounded" } | { kind: "finite"; value: number };

const UNBOUNDED: Bounded = { kind: "unbounded" };

/**
 * An empty field is unlimited; a number is the limit. ↑ from empty starts at the smallest limit,
 * and the unit shows only beside a number ("Unlimited entities" says nothing more).
 */
const boundedCodec = (unlimited: string): NumericCodec<Bounded> => ({
  format: (v) => (v.kind === "unbounded" ? "" : String(v.value)),
  parse: (text, bounds) => {
    if (text.trim() === "") return UNBOUNDED;
    const n = parseNumber(text, bounds);
    return n === null ? null : { kind: "finite", value: n };
  },
  step: (v, delta, b) =>
    v.kind === "unbounded"
      ? delta > 0
        ? { kind: "finite", value: Number.isFinite(b.min) ? b.min : 0 }
        : v
      : { kind: "finite", value: clamp(roundStep(v.value + delta, b.step), b.min, b.max) },
  equal: (a, b) =>
    a.kind === "unbounded" ? b.kind === "unbounded" : b.kind === "finite" && a.value === b.value,
  aria: (v) =>
    v.kind === "unbounded" ? { text: unlimited } : { now: v.value, text: String(v.value) },
});

/**
 * A limit as one number field: empty means unlimited (the placeholder says so), a number caps it.
 * One control, one row, so the field reads the same whichever way it is set.
 */
export function BoundedInput({
  value,
  onChange,
  labels,
  min = 0,
  unit,
  "aria-label": label,
  "data-handle": handle,
}: {
  value: Bounded;
  onChange: (value: Bounded) => void;
  labels: { unlimited: string };
  min?: number;
  unit?: ReactNode;
  "aria-label": string;
  "data-handle"?: string;
}) {
  return (
    <NumericInput<Bounded>
      codec={boundedCodec(labels.unlimited)}
      value={value}
      onChange={onChange}
      placeholder={labels.unlimited}
      min={min}
      integer
      aria-label={label}
      {...(handle ? { "data-handle": handle } : {})}
      {...(unit !== undefined && value.kind === "finite" ? { unit } : {})}
    />
  );
}
