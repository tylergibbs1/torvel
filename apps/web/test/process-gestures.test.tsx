// @vitest-environment jsdom
/**
 * Real pointer and key events through React Flow on the flowchart: a box selection selects what
 * it encloses, and Esc during a block drag puts the block back without an undo entry.
 */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { ToastProvider, TooltipProvider } from "@torvel/ui";
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { useUi } from "../src/state/ui-store.ts";
import { useSpatial } from "../src/workspace/canvas/spatial-store.ts";
import { applySelect, readFlowChanges } from "../src/workspace/process/flow-changes.ts";
import { NODE_H, NODE_W } from "../src/workspace/process/geometry.ts";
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
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
});
afterEach(() => {
  cleanup();
  useUi.getState().select([]);
  useSpatial.getState().dispatch("process", { type: "cancel" });
});

const doc = sampleDocument();

function renderCanvas() {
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
  return { store, container: view.container };
}

/** jsdom lays nothing out, so the viewport is the identity: screen = flowchart coordinates. */
const pointer = { pointerId: 1, isPrimary: true, pointerType: "mouse" } as const;

describe("flowchart box selection", () => {
  it("selects the blocks the box encloses, and keeps them after release", () => {
    const { container } = renderCanvas();
    const target = doc.order[1] as string;
    const at = doc.diagram[target] as { x: number; y: number };
    const pane = container.querySelector(".react-flow__pane") as HTMLElement;
    const from = { clientX: at.x - 8, clientY: at.y - 8 };
    const to = { clientX: at.x + NODE_W + 8, clientY: at.y + NODE_H + 8 };

    fireEvent.keyDown(document, { key: "Shift", code: "ShiftLeft", shiftKey: true });
    fireEvent.pointerDown(pane, { ...pointer, ...from, button: 0, buttons: 1, shiftKey: true });
    for (const k of [0.25, 0.5, 0.75, 1])
      fireEvent.pointerMove(pane, {
        ...pointer,
        clientX: from.clientX + (to.clientX - from.clientX) * k,
        clientY: from.clientY + (to.clientY - from.clientY) * k,
        buttons: 1,
        shiftKey: true,
      });
    fireEvent.pointerUp(pane, { ...pointer, ...to, button: 0, buttons: 0, shiftKey: true });
    fireEvent.click(pane, { ...to, shiftKey: true });
    fireEvent.keyUp(document, { key: "Shift", code: "ShiftLeft" });

    // jsdom measures no ports, so React Flow counts every unmeasured block as inside the box;
    // the exact set is checked in Chrome (scratchpad fix-canvases/box.mjs). Before the fix the
    // selection stayed empty here too.
    expect(useUi.getState().selection).toContain(target);
    expect(useSpatial.getState().interaction.process.kind).toBe("idle");
  });
});

describe("flowchart block drag", () => {
  const dragNode = (container: HTMLElement, id: string, during?: () => void) => {
    const node = container.querySelector(`.react-flow__node[data-id="${id}"]`) as HTMLElement;
    const at = doc.diagram[id] as { x: number; y: number };
    const view = node.ownerDocument.defaultView as Window & typeof globalThis;
    // d3-drag (React Flow's node drag) reads `event.view`, which fireEvent leaves null.
    const mouse = (target: EventTarget, type: string, dx: number, dy: number) =>
      act(() => {
        const e = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === "mouseup" ? 0 : 1,
          clientX: at.x + 20 + dx,
          clientY: at.y + 10 + dy,
        });
        Object.defineProperty(e, "view", { value: view });
        target.dispatchEvent(e);
      });
    mouse(node, "mousedown", 0, 0);
    for (const k of [1, 2, 3, 4]) mouse(node, "mousemove", 30 * k, 20 * k);
    during?.();
    mouse(node, "mousemove", 150, 100);
    mouse(node, "mouseup", 150, 100);
  };

  it("commits a move as one undo step", () => {
    const { store, container } = renderCanvas();
    const id = doc.order[1] as string;
    dragNode(container, id);
    const h = store.getState().history;
    expect(h.present.diagram[id]).not.toEqual(doc.diagram[id]);
    expect(h.past).toHaveLength(1);
  });

  it("puts the block back on Esc and records nothing to undo", () => {
    const { store, container } = renderCanvas();
    const id = doc.order[1] as string;
    dragNode(container, id, () => {
      expect(store.getState().history.present.diagram[id]).not.toEqual(doc.diagram[id]);
      act(() => {
        fireEvent.keyDown(window, { key: "Escape" });
      });
    });
    const h = store.getState().history;
    expect(h.present.diagram[id]).toEqual(doc.diagram[id]);
    expect(h.past).toHaveLength(0);
    expect(h.gestureBase).toBeNull();
    expect(useSpatial.getState().interaction.process.kind).toBe("idle");
  });
});

describe("React Flow change requests", () => {
  it("reads live positions and selection requests from one changeset", () => {
    const read = readFlowChanges([
      { id: "a", type: "position", position: { x: 1, y: 2 } },
      { id: "b", type: "select", selected: true },
      { id: "c", type: "select", selected: false },
      { id: "a", type: "dimensions" },
    ]);
    expect(read.moves).toEqual({ a: { x: 1, y: 2 } });
    expect([...read.select]).toEqual([
      ["b", true],
      ["c", false],
    ]);
  });

  it("adds and removes ids, and keeps the same array when nothing changes", () => {
    const current = ["a", "c"];
    expect(
      applySelect(
        current,
        new Map([
          ["b", true],
          ["c", false],
        ]),
      ),
    ).toEqual(["a", "b"]);
    expect(applySelect(current, new Map([["a", true]]))).toBe(current);
  });
});
