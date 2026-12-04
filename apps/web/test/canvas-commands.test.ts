import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type CameraCommand, cameraCommands } from "../src/workspace/canvas/camera-bus.ts";
import { spatialCommands } from "../src/workspace/canvas/spatial-commands.ts";
import { KEYMAPS } from "../src/workspace/keymap.ts";

const ctx = (tab: string) => ({ tab, split: false, placedSelection: [], minimap: true });
const byId = (tab: string, id: string) => {
  const c = spatialCommands(ctx(tab)).find((x) => x.id === id);
  if (!c) throw new Error(`${id} missing`);
  return c;
};

let off: (() => void) | null = null;
afterEach(() => off?.());

describe("canvas zoom, fit and minimap are registered commands", () => {
  it("zoom and fit work on the flowchart and the plan, and go out on the camera bus", () => {
    const seen: CameraCommand[] = [];
    off = cameraCommands.on((c) => seen.push(c));
    for (const tab of ["process", "layout"]) {
      expect(byId(tab, "view.zoomIn").enabled.ok).toBe(true);
      expect(byId(tab, "camera.fitScene").enabled.ok).toBe(true);
    }
    expect(byId("results", "view.zoomIn").enabled.ok).toBe(false);
    byId("process", "view.zoomIn").run();
    byId("process", "view.zoomReset").run();
    expect(seen).toEqual([{ type: "zoom", direction: 1 }, { type: "zoom-reset" }]);
  });

  it("M toggles the minimap, in both keymaps", () => {
    expect(byId("process", "view.minimap").checked).toBe(true);
    for (const km of Object.values(KEYMAPS)) {
      expect(km["view.minimap"]).toContain("M");
      expect(km["view.zoomIn"]?.length).toBeGreaterThan(0);
    }
  });

  it("canvas docks only hold command buttons (DockCommand), never ad-hoc handlers", () => {
    const root = join(import.meta.dirname, "../src/workspace");
    const files = ["process", "layout", "three"].flatMap((d) =>
      readdirSync(join(root, d))
        .filter((f) => f.endsWith(".tsx"))
        .map((f) => join(root, d, f)),
    );
    const offenders = files.filter((f) => /<DockButton\b/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
