import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import { RecoveryStore } from "../src/recovery.ts";

const writer = join(import.meta.dirname, "fixtures/write-recovery-forever.ts");

let root: string | null = null;
afterEach(async () => {
  if (root !== null) await rm(root, { recursive: true, force: true });
  root = null;
});

/** Kills the writer the moment it reports `revision` written, so the next write is in flight. */
function killAfter(store: RecoveryStore, projectDir: string, revision: number): Promise<number> {
  const child = spawn(process.execPath, [writer, store.dir, projectDir], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  return new Promise((resolve) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (Number(line) !== revision) return;
      child.kill("SIGKILL");
      void exited.then(() => resolve(revision));
    });
  });
}

describe("recovery copies", () => {
  // The desktop SIGKILLs a server that has not exited within its grace period, and a crash can
  // land anywhere. Neither may leave a torn copy that loses the last complete one.
  it("stay complete and loadable when the writer is killed mid-write", async () => {
    root = await mkdtemp(join(tmpdir(), "torvel-kill-"));
    const store = new RecoveryStore(join(root, "recovery"));
    const projectDir = join(root, "line");
    for (const revision of [1, 2, 5, 9]) {
      const written = await killAfter(store, projectDir, revision);
      const copy = await store.read(projectDir);
      expect(copy?.revision).toBeGreaterThanOrEqual(written);
    }
  });
});
