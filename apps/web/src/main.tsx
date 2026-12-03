import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { source } from "./data/source.ts";
import { wireCollaboration } from "./state/collab-store.ts";
import { createModelStore } from "./state/model-store.ts";
import { wireValidation } from "./state/problems-store.ts";
import { connectRunStream } from "./state/run-store.ts";
import { wireApprovalToasts } from "./workspace/agent/approval-toasts.ts";

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from index.html");

const initial = await source.loadProject();
const modelStore = createModelStore(initial);
wireValidation(modelStore);
wireCollaboration(source, modelStore);
wireApprovalToasts(source);
connectRunStream(source);

createRoot(root).render(
  <StrictMode>
    <App modelStore={modelStore} />
  </StrictMode>,
);
