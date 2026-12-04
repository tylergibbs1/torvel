// @vitest-environment jsdom
/**
 * Inline rename on a flowchart block (conformance-canvases row 16): the input keeps the name's
 * 13px size, so the text does not shrink on edit, and the block shows one ring, not the
 * selection ring around the input's own.
 */
import { cleanup, render } from "@testing-library/react";
import { ToastProvider, TooltipProvider } from "@torvel/ui";
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { useUi } from "../src/state/ui-store.ts";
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
afterEach(() => {
  cleanup();
  useUi.getState().setRenaming(null);
  useUi.getState().select([]);
});

const doc = sampleDocument();
const id = doc.order[1] as string;

function renderRenaming() {
  const store = createModelStore({ project: sampleProject, document: doc });
  const view = render(
    <ModelStoreProvider store={store}>
      <ToastProvider>
        <TooltipProvider>
          <ProcessCanvas />
        </TooltipProvider>
      </ToastProvider>
    </ModelStoreProvider>,
  );
  act(() => {
    useUi.getState().select([id]);
    useUi.getState().setRenaming(id);
  });
  return view.container;
}

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);

describe("flowchart inline rename", () => {
  it("edits the name at the name's own 13px size", () => {
    const container = renderRenaming();
    const input = container.querySelector(`[data-handle="canvas:rename:${id}"]`);
    expect(input).not.toBeNull();
    const own = classes(input).filter((c) => /^(md:)?text-\d+$/.test(c));
    expect(own).toEqual(["text-13", "md:text-13"]);
  });

  it("draws one ring: the input's, not the selection ring around it", () => {
    const container = renderRenaming();
    const card = container.querySelector(`[data-handle="canvas:node:${id}"]`);
    expect(classes(card)).not.toContain("flow-selected");
  });
});

describe("flowchart block name at any zoom", () => {
  // Regression: below the readable zoom the name was hidden, so every block was a blank card.
  // The name now has a screen-size floor (11px, `--adorn-name`) and shortens to fit instead.
  it("keeps the name drawn, never below 11px on screen", () => {
    const store = createModelStore({ project: sampleProject, document: doc });
    const { container } = render(
      <ModelStoreProvider store={store}>
        <ToastProvider>
          <TooltipProvider>
            <ProcessCanvas />
          </TooltipProvider>
        </ToastProvider>
      </ModelStoreProvider>,
    );
    const block = doc.blocks[id];
    if (!block) throw new Error("sample block");
    const name = container.querySelector(
      `[data-handle="canvas:node:${id}"] [title="${block.name}"]`,
    );
    expect(name).not.toBeNull();
    expect(classes(name).some((c) => c.includes("invisible"))).toBe(false);
    expect((name as HTMLElement).style.fontSize).toBe("max(13px, var(--adorn-name))");
    expect(adornmentVars(asZoom(0.5))["--adorn-name"]).toBe("22px");
  });
});
