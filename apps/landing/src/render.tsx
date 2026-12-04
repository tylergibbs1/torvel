import { renderToStaticMarkup } from "react-dom/server";
import { App } from "./App.tsx";

/** The page body as HTML, for scripts/prerender.ts. */
export function render(): string {
  return renderToStaticMarkup(<App />);
}
