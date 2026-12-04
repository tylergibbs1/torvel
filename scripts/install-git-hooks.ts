// `prepare` (runs on `pnpm install`): points git at the tracked hooks in scripts/git-hooks.
// Outside a git checkout (a tarball, a container build) there is nothing to install.
import { spawnSync } from "node:child_process";
import { chmodSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const HOOKS = "scripts/git-hooks";

const inside = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: ROOT });
if (inside.status === 0) {
  for (const hook of readdirSync(join(ROOT, HOOKS))) chmodSync(join(ROOT, HOOKS, hook), 0o755);
  const set = spawnSync("git", ["config", "core.hooksPath", HOOKS], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (set.status !== 0) process.exit(set.status ?? 1);
}
