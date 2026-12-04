import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MinimapNode } from "../src/workspace/process/ProcessCanvas.tsx";

// Violet is for selected things only (conformance accent-role): a selected block's accent stroke
// on the minimap must carry the same `data-selected` mark as the block on the canvas.
const box = { id: "a", x: 0, y: 0, width: 10, height: 6, borderRadius: 3, shapeRendering: "auto" };

describe("minimap blocks", () => {
  it("marks a selected block with data-selected, and only a selected one", () => {
    expect(renderToStaticMarkup(<MinimapNode {...box} selected />)).toContain("data-selected");
    expect(renderToStaticMarkup(<MinimapNode {...box} selected={false} />)).not.toContain(
      "data-selected",
    );
  });
});
