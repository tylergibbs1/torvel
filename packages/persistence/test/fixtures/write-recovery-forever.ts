// Writes recovery copies of one project back to back and prints each revision once it is on disk,
// until killed. argv: <recovery folder> <project folder> [stall after revision].
// With a stall, the next write hangs in its fsync (as a slow disk does) and prints "stalled":
// its temp file is on disk, not yet renamed, for the parent to kill it there.
import { open } from "node:fs/promises";
import { join } from "node:path";
import { loadSample } from "@torvel/fixtures";
import { RecoveryStore } from "../../src/recovery.ts";

const [storeDir, projectDir, stall] = process.argv.slice(2);
if (storeDir === undefined || projectDir === undefined) throw new Error("usage: <store> <project>");
const store = new RecoveryStore(storeDir);
const sample = loadSample("warehouse");
const stallAfter = stall === undefined ? Number.POSITIVE_INFINITY : Number(stall);

async function stallFsyncs(): Promise<void> {
  const probe = await open(join(storeDir as string, "..", ".probe"), "w");
  const fileHandle = Object.getPrototypeOf(probe) as { sync: () => Promise<void> };
  await probe.close();
  fileHandle.sync = () => {
    process.stdout.write("stalled\n");
    return new Promise(() => {});
  };
}

for (let revision = 1; ; revision++) {
  if (revision > stallAfter) await stallFsyncs();
  await store.write(projectDir, { ...sample, revision });
  process.stdout.write(`${revision}\n`);
}
