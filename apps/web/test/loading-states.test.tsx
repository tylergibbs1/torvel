// @vitest-environment jsdom
/**
 * Loading states tell the truth (docs/audits/layout-stability.md): while data is on its way a
 * surface shows its skeleton, never the empty state it would show once the answer is "nothing".
 */
import { cleanup, render } from "@testing-library/react";
import { ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentActivity } from "../src/data/types.ts";
import { reloadAgentActivity } from "../src/state/agent-store.ts";
import { AgentFeed } from "../src/workspace/dock/AgentFeed.tsx";

/** The server's answer to the activity request, settled by each test. */
let answer: { resolve: (a: readonly AgentActivity[]) => void; reject: (e: unknown) => void };

vi.mock("../src/data/source.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/data/source.ts")>();
  const fake = Object.create(original.source) as typeof original.source;
  // Live agents, as on a server: subscribing hands back the current (still empty) feed at once.
  Object.defineProperty(fake, "agents", {
    value: {
      subscribeActivity: (listener: (a: readonly AgentActivity[]) => void) => {
        listener([]);
        return () => {};
      },
    },
  });
  Object.defineProperty(fake, "getAgentActivity", {
    value: () =>
      new Promise<readonly AgentActivity[]>((resolve, reject) => {
        answer = { resolve, reject };
      }),
  });
  return { ...original, source: fake };
});

afterEach(cleanup);

/** Renders the feed alone, with a fresh request whose answer the test settles itself. */
function renderFeed() {
  reloadAgentActivity();
  return render(
    <TooltipProvider>
      <ToastProvider>
        <AgentFeed />
      </ToastProvider>
    </TooltipProvider>,
  );
}

describe("agent activity feed", () => {
  it("shows its skeleton, not 'no activity', while the feed loads", async () => {
    const view = renderFeed();
    expect(view.container.querySelector('[aria-busy="true"][role="status"]')).not.toBeNull();
    expect(view.container.querySelector('[data-handle="agent:empty"]')).toBeNull();
  });

  it("says the feed is empty once the answer is empty", async () => {
    const view = renderFeed();
    answer.resolve([]);
    expect(
      await view.findByText((_, el) => el?.getAttribute("data-handle") === "agent:empty"),
    ).toBeTruthy();
  });

  it("says the feed could not load when the request fails", async () => {
    const view = renderFeed();
    answer.reject(new Error("socket closed"));
    expect(
      await view.findByText((_, el) => el?.getAttribute("data-handle") === "agent:failed"),
    ).toBeTruthy();
    expect(view.container.querySelector('[data-handle="agent:empty"]')).toBeNull();
  });
});
