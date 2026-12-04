import type { NativeImage } from "electron";
import { describe, expect, it } from "vitest";
import type { DocumentState } from "../../web/src/workspace/document-status.ts";
import { DocumentStateArg, unsavedPrompt } from "../src/unsaved.ts";

const icon = { isEmpty: () => false } as unknown as NativeImage;

const doc = (status: DocumentState["status"], hasFolder = true): DocumentState => ({
  status,
  name: "Production line",
  hasFolder,
});

describe("the unsaved-changes prompt", () => {
  it("offers Save, Don't Save and Cancel, Save first and Cancel on Escape", () => {
    const p = unsavedPrompt(doc("unsaved"), "close", icon);
    expect(p.buttons).toHaveLength(3);
    expect(p.choices).toEqual(["save", "discard", "cancel"]);
    expect(p.defaultId).toBe(0);
    expect(p.cancelId).toBe(2);
    expect(p.message).toContain("Production line");
    // Torvel's icon, not the runtime's badge: the dialog cannot be built without one.
    expect(p.icon).toBe(icon);
    expect(unsavedPrompt(doc("unsaved"), "switch", icon).message).not.toBe(p.message);
  });

  it("only promises a recovery copy for a project with a folder", () => {
    expect(unsavedPrompt(doc("unsaved", true), "close", icon).detail).not.toBe(
      unsavedPrompt(doc("unsaved", false), "close", icon).detail,
    );
  });
});

describe("the renderer's document state", () => {
  it("is parsed at the boundary", () => {
    expect(DocumentStateArg.safeParse(doc("unsaved")).success).toBe(true);
    expect(
      DocumentStateArg.safeParse({ status: "dirty", name: "x", hasFolder: true }).success,
    ).toBe(false);
    expect(DocumentStateArg.safeParse({ ...doc("clean"), extra: 1 }).success).toBe(false);
  });
});
