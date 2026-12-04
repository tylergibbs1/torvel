import { createHash } from "node:crypto";
import { isEmptyDynamics } from "@torvel/hybrid";
import { listAssets, readAsset } from "./assets.ts";
import { serializeDocument } from "./document.ts";
import { readProjectDir } from "./project-dir.ts";

/**
 * SHA-256 over the canonical project content: `project.json`, `layout.json`
 * and every asset (path and bytes). Stored results (`runs/`), the
 * `.gitignore` and temp files are not content and never change it.
 */
export async function hashProjectDir(dir: string): Promise<string> {
  const loaded = await readProjectDir(dir);
  const hash = createHash("sha256");
  hash.update(
    serializeDocument({
      project: loaded.project,
      layout: loaded.layout,
      ...(isEmptyDynamics(loaded.dynamics) ? {} : { dynamics: loaded.dynamics }),
    }),
  );
  for (const asset of await listAssets(dir)) {
    hash.update(`\0${asset}\0`);
    hash.update(await readAsset(dir, asset));
  }
  return hash.digest("hex");
}
