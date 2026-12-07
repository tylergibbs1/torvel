// @vitest-environment jsdom
/**
 * A canvas must redraw whenever it comes back: a resize clears the WebGL drawing buffer, so a
 * canvas that was hidden or zero-sized while it resized stays blank unless the driver asks for
 * a frame when it can draw again.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrameDriver } from "../src/workspace/three/FrameDriver.tsx";

const three = {
  gl: { domElement: document.createElement("canvas") },
  setFrameloop: vi.fn(),
  advance: vi.fn(),
  invalidate: vi.fn(),
  size: { width: 800, height: 600 },
};

vi.mock("@react-three/fiber", () => ({
  useThree: (pick: (s: typeof three) => unknown) => pick(three),
}));

let intersect: (on: boolean) => void = () => {};

beforeEach(() => {
  three.setFrameloop.mockClear();
  three.invalidate.mockClear();
  three.size = { width: 800, height: 600 };
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
        intersect = (on) => cb([{ isIntersecting: on }]);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setVisibility("visible");
});

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

const idle = <FrameDriver running={false} animating={false} tier="high" />;

describe("FrameDriver", () => {
  it("draws on demand once mounted", () => {
    render(idle);
    expect(three.setFrameloop).toHaveBeenLastCalledWith("demand");
    expect(three.invalidate).toHaveBeenCalled();
  });

  it("redraws when the document becomes visible again", () => {
    render(idle);
    act(() => setVisibility("hidden"));
    expect(three.setFrameloop).toHaveBeenLastCalledWith("never");
    three.invalidate.mockClear();
    act(() => setVisibility("visible"));
    expect(three.setFrameloop).toHaveBeenLastCalledWith("demand");
    expect(three.invalidate).toHaveBeenCalled();
  });

  it("redraws when the canvas scrolls back on screen", () => {
    render(idle);
    act(() => intersect(false));
    expect(three.setFrameloop).toHaveBeenLastCalledWith("never");
    three.invalidate.mockClear();
    act(() => intersect(true));
    expect(three.invalidate).toHaveBeenCalled();
  });

  it("redraws when a zero-sized canvas is resized to a real size", () => {
    three.size = { width: 0, height: 0 };
    const view = render(idle);
    expect(three.setFrameloop).toHaveBeenLastCalledWith("never");
    three.invalidate.mockClear();
    three.size = { width: 1294, height: 868 };
    view.rerender(<FrameDriver running={false} animating={false} tier="high" />);
    expect(three.setFrameloop).toHaveBeenLastCalledWith("demand");
    expect(three.invalidate).toHaveBeenCalled();
  });
});
