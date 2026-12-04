// @vitest-environment jsdom
/**
 * UI-ARCHITECTURE §10.3: while an agent proposal waits, the flowchart and the floor plan mark
 * the blocks it would change with `data-agent-pending`, and nothing else.
 */
import { cleanup, render } from "@testing-library/react";
import { ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import type { AgentActivity } from "../src/data/types.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { ProcessCanvas } from "../src/workspace/process/ProcessCanvas.tsx";

const doc = sampleDocument();
const target = doc.order[2] as string;

const proposal: AgentActivity = {
  id: "p1",
  time: "",
  at: 0,
  agent: "claude",
  command: "model.apply",
  scope: "write",
  summary: "",
  diff: [
    {
      objectId: target,
      object: target,
      subject: "block",
      change: "changed",
      field: "capacity",
      before: "1",
      after: "2",
    },
  ],
  status: "proposed",
  revision: null,
  simTime: null,
  approvalId: null,
};

vi.mock("../src/state/agent-store.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAgentActivity: () => FEED,
}));
const FEED: readonly AgentActivity[] = [proposal];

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

describe("blocks a waiting agent proposal would change", () => {
  it("carry data-agent-pending on the flowchart, and only those", () => {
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
    const marked = [...container.querySelectorAll("[data-agent-pending]")].map((e) =>
      e.getAttribute("data-colour-object"),
    );
    expect(marked).toEqual([target]);
  });
});
