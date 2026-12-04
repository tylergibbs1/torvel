import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { reloadsPage } from "./src/lib/hot-policy.ts";

/** Reloads the page for edits that would hot-swap the window's source or stores. */
const reloadWindowState: Plugin = {
  name: "torvel:reload-window-state",
  hotUpdate({ modules }) {
    if (this.environment.name !== "client" || !reloadsPage(modules)) return;
    this.environment.hot.send({ type: "full-reload" });
    return [];
  },
};

export default defineConfig({
  plugins: [reloadWindowState, react(), tailwindcss()],
  server: { port: 5178, strictPort: false },
  build: { chunkSizeWarningLimit: 2500 },
  test: { include: ["test/**/*.test.{ts,tsx}"], environment: "node" },
});
