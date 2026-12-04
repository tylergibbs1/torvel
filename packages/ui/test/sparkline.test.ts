import { describe, expect, it } from "vitest";
import { breaksLimit, sparklinePoints } from "../src/Sparkline.tsx";

describe("sparkline", () => {
  it("draws nothing until there are two points to join", () => {
    expect(sparklinePoints([])).toBe("");
    expect(sparklinePoints([3])).toBe("");
  });

  it("spans the full box, highest value at the top", () => {
    expect(sparklinePoints([0, 5, 10])).toBe("0,24 50,12 100,0");
  });

  it("keeps a flat series at mid-height and skips non-finite values", () => {
    expect(sparklinePoints([2, Number.NaN, 2])).toBe("0,12 100,12");
  });

  it("flags a limit only while the latest value breaks it", () => {
    expect(breaksLimit([1, 9, 4], { value: 5, kind: "max" })).toBe(false);
    expect(breaksLimit([1, 4, 9], { value: 5, kind: "max" })).toBe(true);
    expect(breaksLimit([9, 4], { value: 5, kind: "min" })).toBe(true);
    expect(breaksLimit([9, 4], undefined)).toBe(false);
  });
});
