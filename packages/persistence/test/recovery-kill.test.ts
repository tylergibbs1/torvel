import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import { RecoveryStore, STALE_TEMP_MS } from "../src/recovery.ts";

const writer = join(import.meta.dirname, "fixtures/write-recovery-forever.ts");

let root: string | null = null;
afterEach(async () => {
  if (root !== null) await rm(root, { recursive: true, force: true });
  root = null;
});

/**
 * Kills the writer once it reports `line`: a revision written (the next write is then in flight,
 * at whatever step it reached) or, with `stall`, "stalled" (the next write's temp is on disk).
 */
function killAt(
  store: RecoveryStore,
  projectDir: string,
  line: string,
  stall?: number,
): Promise<void> {
  const args = [writer, store.dir, projectDir, ...(stall === undefined ? [] : [String(stall)])];
  const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"] });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  return new Promise((resolve) => {
    createInterface({ input: child.stdout }).on("line", (got) => {
      if (got !== line) return;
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

describe("recovery copies", () => {
  // The desktop SIGKILLs a server that has not exited within its grace period, and a crash can
  // land anywhere. Neither may leave a torn copy that loses the last complete one.
  it("stay complete and loadable when the writer is killed mid-write", async () => {
    const { store, projectDir } = await setup();
    for (const revision of [1, 2, 5, 9]) {
      await killAt(store, projectDir, String(revision));
      const copy = await store.read(projectDir);
      expect(copy?.revision).toBeGreaterThanOrEqual(revision);
    }
  });

  it("lose the temp file a killed write left once it is stale, and still load", async () => {
    const { store, projectDir } = await setup();
    await killAt(store, projectDir, "stalled", 3);
    const left = await temps(store);
    expect(left).toHaveLength(1);
    const [killed] = left as [string];
    expect((await store.read(projectDir))?.revision).toBe(3);
    // Restarting long after the crash: the temp is older than any write still running could be.
    const now = Date.now();
    const crashed = (now - STALE_TEMP_MS - 1000) / 1000;
    await utimes(join(store.dir, killed), crashed, crashed);
    // A write another process is running right now, and files that are not copies' temps.
    const liveTemp = `.${basename(store.fileFor(join(projectDir, "..", "other")))}.0123456789ab.tmp`;
    const foreign = ".notes.txt.0123456789ab.tmp";
    for (const name of [liveTemp, foreign]) await writeFile(join(store.dir, name), "{");
    await utimes(join(store.dir, foreign), crashed, crashed);

    await store.removeStaleTemps(now);

    expect((await temps(store)).sort()).toEqual([foreign, liveTemp].sort());
    expect((await store.read(projectDir))?.revision).toBe(3);
  });

  it("are tidied with nothing to do when the store does not exist yet", async () => {
    const { store } = await setup();
    await expect(store.removeStaleTemps()).resolves.toBeUndefined();
  });
});
