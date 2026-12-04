import type { StoreApi } from "zustand";
import type { AgentAccess } from "../../data/source.ts";
import type { ModelState } from "../../state/model-store.ts";

/**
 * Lets agents see the open tab (view.capture). The renderer loads on the first request, so the
 * app does not pay for it until an agent asks.
 */
export function wireViewCapture(
  agents: AgentAccess | null,
  model: StoreApi<ModelState>,
): () => void {
  if (agents === null) return () => {};
  return agents.serveViewCaptures(async (request) => {
    const { captureView } = await import("./capture.ts");
    return captureView(request, model.getState().history.present);
  });
}
