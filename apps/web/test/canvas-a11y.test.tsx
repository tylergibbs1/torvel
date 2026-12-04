// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ToastProvider, TooltipProvider } from "@torvel/ui";
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { useUi } from "../src/state/ui-store.ts";
import { ObjectList } from "../src/workspace/canvas/ObjectList.tsx";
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
  useUi.getState().select([]);
});

const doc = sampleDocument();
const name = (id: string) => doc.blocks[id]?.name ?? "";
const firstPlaced = doc.order.find((id) => doc.layout.footprints[id]) as string;

describe("plan and 3D object list", () => {
  it("lists every placed object as a named option and selects it on click", () => {
    render(<ObjectList canvas="plan" doc={doc} />);
    const list = screen.getByRole("listbox", { name: "Objects on the plan" });
    const option = within(list).getByRole("option", {
      name: new RegExp(`^${name(firstPlaced)}, `),
    });
    expect(option.getAttribute("aria-selected")).toBe("false");
    fireEvent.click(option);
    expect(useUi.getState().selection).toEqual([firstPlaced]);
    expect(option.getAttribute("aria-selected")).toBe("true");
  });

  it("selects with the keyboard: arrows move, Enter selects", () => {
    render(<ObjectList canvas="scene" doc={doc} />);
    const list = screen.getByRole("listbox", { name: "Objects in the 3D view" });
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.keyDown(list, { key: "Enter" });
    const placed = doc.order.filter((id) => doc.layout.footprints[id]);
    expect(useUi.getState().selection).toEqual([placed[1]]);
  });
});

describe("flowchart accessibility", () => {
  const renderCanvas = () => {
    const store = createModelStore({ project: sampleProject, document: doc });
    render(
      <ModelStoreProvider store={store}>
        <ToastProvider>
          <TooltipProvider>
            <ProcessCanvas />
          </TooltipProvider>
        </ToastProvider>
      </ModelStoreProvider>,
    );
    return store;
  };

  it("exposes each block as a named toggle button that reports selection", () => {
    renderCanvas();
    const first = doc.order[0] as string;
    const node = screen.getByRole("button", { name: `${name(first)}, Source` });
    expect(node.getAttribute("aria-pressed")).toBe("false");
    // Connector names are checked on the edge list (flow-nodes.test.ts) and in Chrome's AX tree:
    // jsdom cannot measure ports, so React Flow renders no edges here.
    act(() => useUi.getState().select([first]));
    const pressed = screen.getByRole("button", { name: `${name(first)}, Source` });
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
  });

  it("moves focus along a connection with the arrow keys and selects with Enter", () => {
    renderCanvas();
    const first = doc.order[0] as string;
    const node = screen.getByRole("button", { name: `${name(first)}, Source` });
    node.focus();
    fireEvent.keyDown(node, { key: "ArrowRight" });
    const next = doc.connections.find((x) => x.from === first)?.to as string;
    expect(document.activeElement?.getAttribute("data-id")).toBe(next);
    fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
    expect(useUi.getState().selection).toEqual([next]);
  });
});
