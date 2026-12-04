// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Boot } from "../src/boot/Boot.tsx";
import { STATUS_AFTER_MS } from "../src/boot/boot-phase.ts";

const probeServer = vi.hoisted(() => vi.fn(() => Promise.resolve("ok" as const)));
vi.mock("../src/data/server/probe.ts", () => ({ probeServer }));
vi.mock("../src/data/source.ts", () => ({
  sourceChoice: { kind: "server", endpoint: { url: "http://127.0.0.1:4100", token: "t" } },
}));
vi.mock("../src/boot/load.ts", () => ({
  LoadError: class extends Error {},
  loadWorkspace: () => Promise.resolve(null),
}));
vi.mock("../src/boot/WorkspaceBoundary.tsx", () => ({ WorkspaceBoundary: () => null }));
vi.mock("../src/boot/BootScreen.tsx", () => ({ BootScreen: () => null }));
vi.mock("../src/lib/timings.ts", () => ({ timings: { endAfterPaint: () => () => {} } }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("boot", () => {
  it("stops its waiting timers once the workspace is in", async () => {
    // Regression: a boot that finished inside a second still probed the server at one second.
    vi.useFakeTimers();
    render(<Boot />);
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(STATUS_AFTER_MS * 20);
    });
    expect(probeServer).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
