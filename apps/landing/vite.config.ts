import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

// A static page: React renders it once at build time (scripts/prerender.ts) and ships no
// framework to the browser; src/main.ts drives the demos with plain DOM code.
export default defineConfig({
  plugins: [tailwindcss()],
  build: { target: "es2022", assetsInlineLimit: 0 },
  test: { include: ["test/**/*.test.{ts,tsx}"], environment: "node" },
});
