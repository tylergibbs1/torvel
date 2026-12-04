import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "../../app.css";
import { ToastProvider, TooltipProvider } from "@torvel/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isKitFixtureId, KIT_FIXTURES } from "./fixtures.tsx";
import strings from "./strings.json";

/**
 * One kit fixture, full-bleed on the canvas, for the conformance scan:
 * `/kit-states.html?fixture=<id>&theme=dark|light`. The scanner waits for `data-ready`.
 */
const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "light" ? "light" : "dark";
const id = params.get("fixture");
document.documentElement.dataset.theme = theme;

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from kit-states.html");

function Page() {
  if (!isKitFixtureId(id)) return <p className="p-6 text-13 text-danger">{strings.notFound}</p>;
  const Fixture = KIT_FIXTURES[id];
  return (
    <main data-ready className="flex h-full items-center justify-center bg-canvas p-8 text-fg">
      <div data-handle={`kit:${id}`} className="flex min-h-28 items-center surface-card px-5 py-6">
        <Fixture />
      </div>
    </main>
  );
}

createRoot(root).render(
  <StrictMode>
    <TooltipProvider>
      <ToastProvider theme={theme}>
        <Page />
      </ToastProvider>
    </TooltipProvider>
  </StrictMode>,
);
