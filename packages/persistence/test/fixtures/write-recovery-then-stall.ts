// Writes recovery copies of one project, printing each revision once it is on disk, then hangs
// the next write at one fsync (as a slow disk does) and prints "stalled" for the parent to kill
// it there. argv: <recovery folder> <project folder> <revisions written first> <file|dir>.
// "file" hangs the temp file's fsync, before the rename; "dir" the folder's, after it.
import { open } from "node:fs/promises";
import { join } from "node:path";
import { loadSample } from "@torvel/fixtures";
import { RecoveryStore } from "../../src/recovery.ts";

const [storeDir, projectDir, before, at] = process.argv.slice(2);
if (storeDir === undefined || projectDir === undefined || (at !== "file" && at !== "dir"))
  throw new Error("usage: <store> <project> <revisions> <file|dir>");
const store = new RecoveryStore(storeDir);
const sample = loadSample("warehouse");
const revisions = Number(before);

for (let revision = 1; revision <= revisions; revision++) {
  await store.write(projectDir, { ...sample, revision });
  process.stdout.write(`${revision}\n`);
}

// writeFileAtomic fsyncs the temp file, renames it, then fsyncs the folder: two syncs per write.
const probe = await open(join(storeDir, "..", ".probe"), "w");
const fileHandle = Object.getPrototypeOf(probe) as { sync: () => Promise<void> };
await probe.close();
const sync = fileHandle.sync;
let syncs = 0;
fileHandle.sync = function (this: unknown) {
  syncs++;
  if (syncs < (at === "file" ? 1 : 2)) return sync.call(this);
  process.stdout.write("stalled\n");
  return new Promise(() => {});
};
await store.write(projectDir, { ...sample, revision: revisions + 1 });
