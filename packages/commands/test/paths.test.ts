import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRoot, resolveUserPath } from "../src/paths.ts";
import { AGENT, GUI } from "./helpers.ts";

function project() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "torvel-paths-")));
  mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, ".git", "config"), "");
  writeFileSync(join(dir, ".env"), "SECRET=1");
  mkdirSync(join(dir, "node_modules", "x"), { recursive: true });
  mkdirSync(join(dir, "data"));
  return dir;
}

const refused = (fn: () => unknown) =>
  expect(fn).toThrow(expect.objectContaining({ code: "unsafe_path" }));

describe("agent file scope", () => {
  it("keeps hidden files and node_modules out of reach under a project folder", () => {
    const dir = project();
    const roots = { explicit: [], implicit: [dir] };
    expect(resolveUserPath(AGENT, join(dir, "data", "cycle.csv"), roots)).toBe(
      join(dir, "data", "cycle.csv"),
    );
    refused(() => resolveUserPath(AGENT, join(dir, ".env"), roots));
    refused(() => resolveUserPath(AGENT, join(dir, ".git", "config"), roots));
    refused(() => resolveUserPath(AGENT, join(dir, "node_modules", "x", "a.js"), roots));
    refused(() => resolveUserPath(AGENT, join(dir, "data", "..", ".env"), roots));
  });

  it("allows them under a folder the user named with --root", () => {
    const dir = project();
    const roots = { explicit: [dir], implicit: [] };
    expect(resolveUserPath(AGENT, join(dir, ".env"), roots)).toBe(join(dir, ".env"));
    expect(resolveUserPath(AGENT, join(dir, ".git", "config"), roots)).toBe(
      join(dir, ".git", "config"),
    );
  });

  it("refuses traversal out of every root", () => {
    const dir = project();
    const roots = { explicit: [join(dir, "data")], implicit: [] };
    refused(() => resolveUserPath(AGENT, join(dir, "data", "..", "..", "etc", "passwd"), roots));
    refused(() => resolveUserPath(AGENT, "/etc/passwd", roots));
  });

  it("refuses a symlink that leads out of the root or into a hidden folder", () => {
    const dir = project();
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "torvel-outside-")));
    writeFileSync(join(outside, "id_rsa"), "key");
    symlinkSync(outside, join(dir, "data", "ssh"));
    symlinkSync(join(dir, ".git"), join(dir, "data", "repo"));
    for (const roots of [
      { explicit: [], implicit: [dir] },
      { explicit: [dir], implicit: [] },
    ]) {
      refused(() => resolveUserPath(AGENT, join(dir, "data", "ssh", "id_rsa"), roots));
    }
    refused(() =>
      resolveUserPath(AGENT, join(dir, "data", "repo", "config"), {
        explicit: [],
        implicit: [dir],
      }),
    );
  });

  it("does not limit the GUI and CLI", () => {
    expect(resolveUserPath(GUI, "/etc/hosts", { explicit: [], implicit: [] })).toBe("/etc/hosts");
  });
});

describe("checkRoot", () => {
  it("refuses the filesystem root and the home folder", () => {
    expect(checkRoot("/")).toMatch(/filesystem root/);
    expect(checkRoot(homedir())).toMatch(/home folder/);
    expect(checkRoot(join(homedir(), ".."))).toMatch(/contains the home folder/);
  });

  it("accepts a project folder and reports a missing one", () => {
    expect(checkRoot(project())).toBeNull();
    expect(checkRoot(join(tmpdir(), "no-such-torvel-root"))).toMatch(/does not exist/);
  });
});
