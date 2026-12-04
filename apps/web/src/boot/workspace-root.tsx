import { App } from "../App.tsx";
import type { WorkspaceSource } from "../data/source.ts";
import { source } from "../data/source.ts";
import { wireCollaboration } from "../state/collab-store.ts";
import { connectHistoryStream } from "../state/kpi-history.ts";
import { createModelStore } from "../state/model-store.ts";
import { wireValidation } from "../state/problems-store.ts";
import { connectRunStream } from "../state/run-store.ts";
import { wireWorkspacePublish } from "../state/workspace-publish.ts";
import { wireApprovalToasts } from "../workspace/agent/approval-toasts.tsx";
import { wireTaskNotices } from "../workspace/task-notices.ts";
import { wireTimings } from "../workspace/timing-wires.ts";
import { wireViewCapture } from "../workspace/view-capture/wire.ts";

type Loaded = Awaited<ReturnType<WorkspaceSource["loadProject"]>>;

/** Wires the stores to the source around the loaded project and returns the app to render. */
export function workspaceRoot(initial: Loaded) {
  const modelStore = createModelStore(initial);
  wireValidation(modelStore);
  wireCollaboration(source, modelStore);
  wireApprovalToasts(source);
  wireTaskNotices(source);
  connectRunStream(source);
  connectHistoryStream(source);
  wireTimings(source);
  wireWorkspacePublish(source.agents);
  wireViewCapture(source.agents, modelStore);
  return <App modelStore={modelStore} />;
}
