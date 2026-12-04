import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import { RecoveryStore, STALE_TEMP_MS } from "../src/recovery.ts";

const writer = join(import.meta.dirname, "fixtures/write-recovery-then-stall.ts");

let root: string | null = null;
afterEach(async () => {
  if (root !== null) await rm(root, { recursive: true, force: true });
  root = null;
});

/**
 * Writes `written` copies in a child process, then SIGKILLs it while its next write hangs in an
 * fsync: the temp file's ("file", before the rename) or the folder's ("dir", after it). The kill
 * waits for the child to say it is there, so it lands at that point whatever the machine's load.
 */
function killMidWrite(
  store: RecoveryStore,
  projectDir: string,
  written: number,
  at: "file" | "dir",
) {
  const child = spawn(process.execPath, [writer, store.dir, projectDir, String(written), at], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  return new Promise<void>((resolve) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line !== "stalled") return;
      child.kill("SIGKILL");
      void exited.then(resolve);
    });
  });
}

const temps = async (store: RecoveryStore) =>
  (await readdir(store.dir)).filter((name) => name.endsWith(".tmp"));

async function setup() {
  root = await mkdtemp(join(tmpdir(), "torvel-kill-"));
  return { store: new RecoveryStore(join(root, "recovery")), projectDir: join(root, "line") };
}

// The desktop SIGKILLs a server that has not exited within its grace period, and a crash can land
// anywhere. Neither may leave a torn copy that loses the last complete one.
describe("a recovery copy whose writer is killed mid-write", () => {
  it("before the rename, keeps the last complete copy; the stale temp goes later", async () => {
    const { store, projectDir } = await setup();
    await killMidWrite(store, projectDir, 3, "file");
    const left = await temps(store);
    expect(left).toHaveLength(1);
    const [killed] = left as [string];
    expect((await store.read(projectDir))?.revision).toBe(3);
    // Restarting long after the crash: the temp is older than any write still running could be.
    const now = Date.now();
    const crashed = (now - STALE_TEMP_MS - 1000) / 1000;
    await utimes(join(store.dir, killed), crashed, crashed);
    // A write another process is running right now, and a file that is not a copy's temp.
    const liveTemp = `.${basename(store.fileFor(join(projectDir, "..", "other")))}.0123456789ab.tmp`;
    const foreign = ".notes.txt.0123456789ab.tmp";
    for (const name of [liveTemp, foreign]) await writeFile(join(store.dir, name), "{");
    await utimes(join(store.dir, foreign), crashed, crashed);

    await store.removeStaleTemps(now);

    expect((await temps(store)).sort()).toEqual([foreign, liveTemp].sort());
    expect((await store.read(projectDir))?.revision).toBe(3);
  });

  it("after the rename, holds the new copy complete and leaves no temp", async () => {
    const { store, projectDir } = await setup();
    await killMidWrite(store, projectDir, 3, "dir");
    expect(await temps(store)).toEqual([]);
    expect((await store.read(projectDir))?.revision).toBe(4);
  });
});

describe("removing stale temps", () => {
  it("has nothing to do when the store does not exist yet", async () => {
    const { store } = await setup();
    await expect(store.removeStaleTemps()).resolves.toBeUndefined();
  });
});
