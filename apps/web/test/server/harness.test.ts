import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSession, RecoveryStore } from "@torvel/commands";
import { afterEach, describe, expect, it } from "vitest";
import { ServerWorkspaceSource } from "../../src/data/server/server-source.ts";
import type { ModelDocument } from "../../src/data/types.ts";
import { connect, scratchFolders, startTestServer } from "./harness.ts";

/**
 * A recovery store whose writes hold until `open()`, as a slow fsync under load does. Opening it
 * stands in for the disk catching up; whatever is still in flight then shows in `inFlight`.
 */
class HeldStore extends RecoveryStore {
  inFlight = 0;
  private readonly held = Promise.withResolvers<void>();
  open(): void {
    this.held.resolve();
  }
  override async write(...args: Parameters<RecoveryStore["write"]>): Promise<void> {
    this.inFlight++;
    try {
      await this.held.promise;
      await super.write(...args);
    } finally {
      this.inFlight--;
    }
  }
}

function withAssemblyServers(doc: ModelDocument, servers: number): ModelDocument {
  const assembly = doc.blocks.proc_assembly;
  if (assembly?.kind !== "processor") throw new Error("sample changed");
  return { ...doc, blocks: { ...doc.blocks, proc_assembly: { ...assembly, servers } } };
}

const scratch = scratchFolders();
afterEach(() => scratch.removeAll());

// server-source's recovery test failed under load with ENOTEMPTY: it removed its scratch folder
// while the session was still writing a recovery copy into it, because stopping the test server
// left the session running. Stopping it now settles the session's writes first.
describe("test server", () => {
  it("leaves no recovery copy being written once stopped", async () => {
    const root = await scratch.make("torvel-harness-");
    const store = new HeldStore(join(root, "recovery"));
    const session = createSession({ recovery: { store, autosaveDelayMs: 0 } });
    // The disk catches up only once something waits for the session to settle.
    const dispose = session.dispose.bind(session);
    session.dispose = () => {
      store.open();
      return dispose();
    };
    const server = await startTestServer({ session });
    const client = connect(server.endpoint);
    const source = new ServerWorkspaceSource(client, { scheduleFrame: () => () => {} });
    const loaded = await source.loadProject();
    const dir = join(root, "project");
    await source.save(loaded.document, loaded.project.revision, { dir });
    await source.keepRecoveryCopy(withAssemblyServers(loaded.document, 4));
    client.close();
    await server.stop();
    expect(store.inFlight).toBe(0);
    expect(await store.read(dir)).not.toBeNull();
    store.open();
  });
});

describe("server tests", () => {
  // The class of bug above: a test that removes a folder itself can do it while a session still
  // writes there. Scratch folders come from scratchFolders(), removed after servers stop.
  it("make and remove scratch folders only through scratchFolders()", () => {
    const dir = new URL("./", import.meta.url);
    const offenders = readdirSync(dir)
      .filter((f) => f.endsWith(".test.ts") || f.endsWith(".test.tsx"))
      .filter((f) =>
        /\b(?:mkdtemp|rm|rmSync|mkdtempSync)\(/.test(readFileSync(new URL(f, dir), "utf8")),
      );
    expect(offenders).toEqual([]);
  });
});
