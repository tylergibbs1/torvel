import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../bin/torvel.js", import.meta.url));

// Agents pipe `--json` output into other tools. A pipe buffers 64 KiB; the rest is written
// asynchronously, so exiting right after write() cuts it off. The slow reader is a real shell
// pipe, as an agent's would be: Node's own child streams can start flowing before a reader is
// attached (Node 24.22), which loses data in the test itself rather than in the CLI.
describe("torvel writing to a slow pipe", () => {
  it("delivers all of a large --json output", async () => {
    // `sleep` stands in for a reader that lags; no event announces it, so it can't be awaited.
    const script = `"$0" "$1" design --json; echo "exit:$?" >&2`;
    const child = spawn("sh", ["-c", `(${script}) | (sleep 0.5; cat)`, process.execPath, BIN], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString();
    });
    await new Promise((r) => child.on("close", r));
    expect(stderr).toBe("exit:0\n");
    const text = Buffer.concat(out).toString("utf8");
    expect(text.length).toBeGreaterThan(65_536);
    expect(() => JSON.parse(text)).not.toThrow();
  }, 30_000);
});
