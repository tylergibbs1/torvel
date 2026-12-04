// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { adornmentVars, asZoom } from "../src/workspace/canvas/screen-space.ts";
import { ProcessCanvas } from "../src/workspace/process/ProcessCanvas.tsx";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  globalThis.DOMMatrixReadOnly ??= class {
    m22 = 1;
  } as unknown as typeof DOMMatrixReadOnly;
});
afterEach(cleanup);

// The canvas wrote its adornment sizes from a child's layout effect, which runs before the
// parent's ref is attached; nothing wrote them until the zoom changed. A flowchart that opened
// at exactly 100% never got them, so each block's state glyph grew to fill the card and covered
// its name. The sizes are on the wrapper from the first paint, whatever the zoom.
describe("flowchart adornment sizes", () => {
  it("are on the canvas from the first render, before any zoom", () => {
    const store = createModelStore({ project: sampleProject, document: sampleDocument() });
    const { container } = render(
      <ModelStoreProvider store={store}>
        <ToastProvider>
          <TooltipProvider>
            <ProcessCanvas />
          </TooltipProvider>
        </ToastProvider>
      </ModelStoreProvider>,
    );
    const wrapper = container.querySelector<HTMLElement>('[role="application"]');
    const expected = adornmentVars(asZoom(1));
    for (const [name, value] of Object.entries(expected))
      expect(wrapper?.style.getPropertyValue(name), name).toBe(value);
    expect(wrapper?.dataset.detail).toBeDefined();
  });
});
