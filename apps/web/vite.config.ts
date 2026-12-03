import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5178, strictPort: false },
  build: { chunkSizeWarningLimit: 2500 },
  test: { include: ["test/**/*.test.{ts,tsx}"], environment: "node" },
});
