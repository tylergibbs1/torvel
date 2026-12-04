// Renders public/og.png (1200 × 630), the link-preview card, from the built page itself: at #og
// the page hides everything but the headline and the hero demo's poster frame (see app.css).
// Needs Google Chrome (set CHROME to its binary if it lives elsewhere) and the built site served:
//   pnpm build && pnpm preview, then node scripts/gen-og.ts [url]   (default http://localhost:4173/)
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = new URL("#og", process.argv[2] ?? "http://localhost:4173/").href;
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const out = join(import.meta.dirname, "..", "public", "og.png");
const profile = mkdtempSync(join(tmpdir(), "torvel-og-"));

try {
  execFileSync(chrome, [
    "--headless=new",
    `--user-data-dir=${profile}`,
    "--hide-scrollbars",
    "--force-prefers-reduced-motion",
    "--window-size=1200,630",
    "--virtual-time-budget=3000",
    `--screenshot=${out}`,
    url,
  ]);
  console.log(`Wrote ${out}`);
} finally {
  // Chrome can still be writing its profile as it exits; retry the removal until it lets go.
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
