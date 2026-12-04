// @vitest-environment jsdom
/**
 * The agent token popover's new-token form (conformance-run-agent C5): the name starts empty
 * with a placeholder, never a guessed agent, and creating without a name says why instead of
 * silently doing nothing.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentAccess } from "../src/data/source.ts";
import { t } from "../src/locales/t.ts";
import { NewToken } from "../src/workspace/agent/AgentAccessPanel.tsx";

afterEach(cleanup);

function renderForm(
  issue: () => Promise<{ token: string }> = () => Promise.resolve({ token: "secret" }),
) {
  const createToken = vi.fn(issue);
  const agents = { createToken } as unknown as AgentAccess;
  const view = render(
    <ToastProvider>
      <TooltipProvider>
        <NewToken agents={agents} />
      </TooltipProvider>
    </ToastProvider>,
  );
  const input = view.container.querySelector<HTMLInputElement>('[data-handle="agent:token-name"]');
  const create = view.container.querySelector<HTMLButtonElement>(
    '[data-handle="agent:create-token"]',
  );
  if (!input || !create) throw new Error("form");
  return { input, create, createToken };
}

describe("new agent token form", () => {
  it("starts with an empty name and a placeholder, not a default agent", () => {
    const { input } = renderForm();
    expect(input.value).toBe("");
    expect(input.placeholder).toBe(t("agent.tokenNamePlaceholder"));
  });

  it("explains an empty name on Create and issues nothing", () => {
    const { input, create, createToken } = renderForm();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(create);
    expect(createToken).not.toHaveBeenCalled();
    expect(screen.getByText(t("agent.tokenNameRequired"))).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("creates with the trimmed name once one is typed", () => {
    const { input, create, createToken } = renderForm();
    fireEvent.click(create);
    fireEvent.change(input, { target: { value: " claude-code " } });
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    fireEvent.click(create);
    expect(createToken).toHaveBeenCalledWith("claude-code", ["read", "write"], ["write"]);
  });

  it("issues one token for a double click while the first request is in flight", () => {
    // Regression: nothing marked the request as pending, so a second click issued a second live
    // token whose secret was never shown.
    const { input, create, createToken } = renderForm(() => new Promise(() => {}));
    fireEvent.change(input, { target: { value: "claude-code" } });
    fireEvent.click(create);
    fireEvent.click(create);
    expect(createToken).toHaveBeenCalledTimes(1);
    expect(create.disabled).toBe(true);
  });
});
