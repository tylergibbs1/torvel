// Writes recovery copies of one project back to back and prints each revision once it is on disk,
// until killed. argv: <recovery folder> <project folder>.
import { loadSample } from "@torvel/fixtures";
import { RecoveryStore } from "../../src/recovery.ts";

const [storeDir, projectDir] = process.argv.slice(2);
if (storeDir === undefined || projectDir === undefined) throw new Error("usage: <store> <project>");
const store = new RecoveryStore(storeDir);
const sample = loadSample("warehouse");
for (let revision = 1; ; revision++) {
  await store.write(projectDir, { ...sample, revision });
  process.stdout.write(`${revision}\n`);
}
