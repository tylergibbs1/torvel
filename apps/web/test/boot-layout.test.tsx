import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BootScreen } from "../src/boot/BootScreen.tsx";
import { PANEL_REGISTRY } from "../src/state/panels.ts";
import { FOLDED_BAR_PX } from "../src/workspace/PanelSplit.tsx";

// The boot skeleton hands over to the workspace in place, so it must be the workspace's frame:
// the same cards, folded bars and panel sizes, or every boot ends with a jump.
const actions = { retry: () => {}, openSample: () => {} };
const html = () =>
  renderToStaticMarkup(
    <BootScreen phase={{ kind: "connecting", wait: "quiet" }} address="" actions={actions} />,
  );

describe("boot skeleton matches the workspace frame", () => {
  it("draws panels with the workspace's own PanelCard and CollapsedPanelBar, not its own cards", () => {
    const text = readFileSync(new URL("../src/boot/BootScreen.tsx", import.meta.url), "utf8");
    expect(text).toContain("<PanelCard stage>");
    expect(text).toContain("<CollapsedPanelBar>");
    // The old hand-drawn frame: its own stage card, a 248 px column and a 32 px dock strip.
    expect(text).not.toMatch(/surface-card rounded-tl-stage|w-62|h-8 shrink-0 surface-card/);
  });

  it("uses Shell's frame padding and the stored panel sizes", () => {
    const shell = readFileSync(new URL("../src/workspace/Shell.tsx", import.meta.url), "utf8");
    const frame = "flex min-h-0 flex-1 px-0.75 pb-0.75";
    expect(shell).toContain(`className="${frame}"`);
    const out = html();
    expect(out).toContain(`class="${frame}"`);
    const projects = PANEL_REGISTRY.find((p) => p.id === "projects")?.default;
    expect(out).toContain(`flex-basis:${projects}px`);
    // Folded by default: the palette and the dock are the shared folded bars, one height.
    expect(out.match(new RegExp(`height:${FOLDED_BAR_PX}px`, "g"))).toHaveLength(2);
  });
});
