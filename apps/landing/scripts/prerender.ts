// Runs after `vite build`: renders the page with React once, puts the HTML into dist/index.html,
// and writes the files a static site needs beside it (favicons drawn from the logo geometry,
// robots.txt, sitemap.xml and the release feed). The browser gets no React at all.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";
import { faviconSvg, png, squareTileSvg } from "../../../packages/ui/scripts/brand-assets.ts";
import { feed, robots, SITE, sitemap } from "../src/site.ts";

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");

const vite = await createServer({
  root,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
try {
  const { render } = (await vite.ssrLoadModule("/src/render.tsx")) as { render: () => string };
  const page = join(dist, "index.html");
  const html = readFileSync(page, "utf8");
  if (!html.includes("<!--app-->")) throw new Error("dist/index.html has no <!--app--> slot");
  writeFileSync(page, html.replace("<!--app-->", render()));
} finally {
  await vite.close();
}

const files: Record<string, string | Buffer> = {
  "favicon.svg": faviconSvg(),
  "favicon-32.png": png(squareTileSvg(32)),
  "apple-touch-icon.png": png(squareTileSvg(180, true)),
  "robots.txt": robots(),
  "sitemap.xml": sitemap(),
  "releases.xml": feed(),
};
for (const [name, data] of Object.entries(files)) writeFileSync(join(dist, name), data);
console.log(`Prerendered ${SITE.url} into dist/ with ${Object.keys(files).length} static files.`);
