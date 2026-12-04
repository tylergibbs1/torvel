import { describe, expect, it } from "vitest";
import { runAnnouncement } from "../src/workspace/run-announcer.tsx";
import { windowTitle } from "../src/workspace/window-title.ts";

describe("windowTitle", () => {
  it("names project, scenario and app", () => {
    expect(windowTitle("Line A", "Baseline")).toBe("Line A — Baseline — Torvel");
  });
  it("leaves out an unknown scenario", () => {
    expect(windowTitle("Line A", null)).toBe("Line A — Torvel");
  });
});

describe("runAnnouncement", () => {
  it("speaks on transitions only", () => {
    expect(runAnnouncement(null, "running")).toBe("Run running");
    expect(runAnnouncement("running", "running")).toBeNull();
    expect(runAnnouncement("running", "paused")).toBe("Run paused");
    expect(runAnnouncement("running", "completed")).toBe("Run completed");
  });
  it("says the run stopped when it goes away, and nothing before any run", () => {
    expect(runAnnouncement("paused", null)).toBe("Run stopped");
    expect(runAnnouncement(null, null)).toBeNull();
  });
});
