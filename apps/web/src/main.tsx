// First: moves settings saved under the old product name before any store reads them.
import "./legacy-name.ts";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Boot } from "./boot/Boot.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from index.html");

// Rendered before anything is loaded, so the window never sits blank. Store wiring that needs
// the loaded project lives in boot/workspace-root.tsx.
createRoot(root).render(
  <StrictMode>
    <Boot />
  </StrictMode>,
);
