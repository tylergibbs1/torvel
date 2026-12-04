import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { moveLegacyUserData } from "../src/legacy-name.ts";

const appData = () => mkdtempSync(join(tmpdir(), "torvel-appdata-"));

describe("desktop data saved before the rename to Torvel", () => {
  it("moves from the old app folder to the new one", () => {
    const root = appData();
    mkdirSync(join(root, "Unbuilt"));
    writeFileSync(join(root, "Unbuilt", "window-state.json"), '{"w":1}');
    const current = join(root, "Torvel");
    expect(moveLegacyUserData(root, current)).toBe(join(root, "Unbuilt"));
    expect(readFileSync(join(current, "window-state.json"), "utf8")).toBe('{"w":1}');
    expect(existsSync(join(root, "Unbuilt"))).toBe(false);
  });

  it("moves the development build's folder too", () => {
    const root = appData();
    mkdirSync(join(root, "@unbuilt", "desktop"), { recursive: true });
    writeFileSync(join(root, "@unbuilt", "desktop", "presence.json"), "{}");
    const current = join(root, "@torvel", "desktop");
    moveLegacyUserData(root, current);
    expect(existsSync(join(current, "presence.json"))).toBe(true);
  });

  it("never touches a folder the new name already has", () => {
    const root = appData();
    mkdirSync(join(root, "Unbuilt"));
    mkdirSync(join(root, "Torvel"));
    writeFileSync(join(root, "Torvel", "a.json"), "new");
    expect(moveLegacyUserData(root, join(root, "Torvel"))).toBeNull();
    expect(readFileSync(join(root, "Torvel", "a.json"), "utf8")).toBe("new");
    expect(existsSync(join(root, "Unbuilt"))).toBe(true);
  });
});
