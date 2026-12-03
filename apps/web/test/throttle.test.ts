import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { latestThrottle } from "../src/lib/throttle.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => vi.useRealTimers());

describe("latestThrottle", () => {
  it("delivers the first value at once and the last value of a burst when the window ends", () => {
    const got: number[] = [];
    const th = latestThrottle<number>(100, (v) => got.push(v));
    th.push(1);
    th.push(2);
    th.push(3);
    expect(got).toEqual([1]);
    vi.advanceTimersByTime(100);
    expect(got).toEqual([1, 3]);
    vi.advanceTimersByTime(500);
    expect(got).toEqual([1, 3]);
  });

  it("delivers urgent values at once and drops the pending one they replace", () => {
    const got: number[] = [];
    const th = latestThrottle<number>(100, (v) => got.push(v));
    th.push(1);
    th.push(2);
    th.push(3, { urgent: true });
    vi.advanceTimersByTime(500);
    expect(got).toEqual([1, 3]);
  });

  it("stops delivering after cancel", () => {
    const got: number[] = [];
    const th = latestThrottle<number>(100, (v) => got.push(v));
    th.push(1);
    th.push(2);
    th.cancel();
    vi.advanceTimersByTime(500);
    expect(got).toEqual([1]);
  });
});
