import { describe, expect, it } from "vitest";
import { desktopWindow } from "../src/data/desktop.ts";
import { INSET_PADDING, titlebarInset } from "../src/workspace/titlebar.ts";

describe("toolbar as title bar", () => {
  it("leaves room for the macOS traffic lights, except in fullscreen", () => {
    expect(titlebarInset("mac", false)).toBe("traffic-lights");
    expect(titlebarInset("mac", true)).toBe("none");
  });

  it("leaves room for caption buttons on Windows and Linux", () => {
    expect(titlebarInset("windows", false)).toBe("caption-buttons");
    expect(titlebarInset("linux", true)).toBe("caption-buttons");
  });

  it("reserves nothing in a plain browser", () => {
    expect(titlebarInset(null, false)).toBe("none");
    expect(INSET_PADDING.none).toBe("ps-3 pe-2");
  });

  it("recognises the preload's window bridge only when it is complete", () => {
    const window = { platform: "mac", onFullscreenChange: () => () => {}, setTheme: () => {} };
    expect(desktopWindow({ torvel: { window } })?.platform).toBe("mac");
    expect(desktopWindow({ torvel: { window: { ...window, platform: "beos" } } })).toBeNull();
    expect(desktopWindow({ torvel: { window: { platform: "mac" } } })).toBeNull();
    expect(desktopWindow({})).toBeNull();
  });
});
