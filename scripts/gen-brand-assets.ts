// Writes the logo's favicons and app icons from packages/ui/src/logo-geometry.ts (see
// packages/ui/scripts/brand-assets.ts). `--check` writes nothing and exits 1 if any file is stale.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { brandAssets } from "../packages/ui/scripts/brand-assets.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
};

const assets = brandAssets();
if (process.argv.includes("--check")) {
  const stale = [...assets]
    .filter(([path, data]) => !read(root + path)?.equals(Buffer.from(data)))
    .map(([path]) => path);
  if (stale.length > 0) {
    console.error(`Stale: ${stale.join(", ")}\nRun \`pnpm gen:brand\` and commit the result.`);
    process.exit(1);
  }
} else {
  for (const [path, data] of assets) {
    mkdirSync(dirname(root + path), { recursive: true });
    writeFileSync(root + path, data);
  }
  process.stdout.write(`Wrote ${assets.size} files.\n`);
}
