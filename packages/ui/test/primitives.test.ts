import { describe, expect, it } from "vitest";
import { parseNumber } from "../src/Input.tsx";
import { litSegments } from "../src/Meter.tsx";

describe("litSegments", () => {
  it("lights only fully reached segments", () => {
    expect(litSegments(0, 10)).toBe(0);
    expect(litSegments(0.09, 10)).toBe(0);
    expect(litSegments(0.1, 10)).toBe(1);
    expect(litSegments(0.3, 10)).toBe(3);
    expect(litSegments(1, 24)).toBe(24);
  });

  it("clamps out-of-range and non-finite values", () => {
    expect(litSegments(-1, 10)).toBe(0);
    expect(litSegments(2, 10)).toBe(10);
    expect(litSegments(Number.NaN, 10)).toBe(0);
  });
});

describe("parseNumber", () => {
  const any = { min: -Infinity, max: Infinity, integer: false };
  it("accepts finite numbers and digit separators", () => {
    expect(parseNumber("12.5", any)).toBe(12.5);
    expect(parseNumber(" 1_000 ", any)).toBe(1000);
  });
  it("rejects empty, non-numeric, out-of-range and fractional-when-integer input", () => {
    expect(parseNumber("", any)).toBeNull();
    expect(parseNumber("abc", any)).toBeNull();
    expect(parseNumber("Infinity", any)).toBeNull();
    expect(parseNumber("-1", { ...any, min: 0 })).toBeNull();
    expect(parseNumber("1.5", { ...any, integer: true })).toBeNull();
  });
});
