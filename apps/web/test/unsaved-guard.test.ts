import { describe, expect, it } from "vitest";
import type { OpenTarget } from "../src/data/source.ts";
import {
  confirmLeave,
  type DocumentState,
  documentStatus,
  type LeaveGuardDeps,
  promptsOnLeave,
  type UnsavedChoice,
} from "../src/workspace/document-status.ts";
import { switchProject } from "../src/workspace/project-switch.ts";

const doc = (status: DocumentState["status"], hasFolder = true): DocumentState => ({
  status,
  name: "Production line",
  hasFolder,
});

const saved = { id: "saved" };
const edited = { id: "edited" };

describe("whether leaving the project loses work", () => {
  it("is clean when the editor shows the document as last saved", () => {
    expect(documentStatus({ present: saved, saved, saving: false })).toBe("clean");
  });

  it("is unsaved after an edit, a bundled sample included (its first document is the saved one)", () => {
    expect(documentStatus({ present: edited, saved, saving: false })).toBe("unsaved");
  });

  it("is saving while any save is in flight, so a leave waits and then looks again", () => {
    expect(documentStatus({ present: edited, saved, saving: true })).toBe("saving");
    expect(documentStatus({ present: { id: "later" }, saved, saving: true })).toBe("saving");
  });

  it("prompts only for unsaved work: never when clean, never while its save is in flight", () => {
    expect(promptsOnLeave("clean")).toBe(false);
    expect(promptsOnLeave("saving")).toBe(false);
    expect(promptsOnLeave("unsaved")).toBe(true);
  });
});

/** A renderer that records what the guard asked of it. */
function fake(
  initial: DocumentState,
  options: { choice?: UnsavedChoice; saves?: boolean; settlesTo?: DocumentState } = {},
) {
  const calls: string[] = [];
  const deps: LeaveGuardDeps = {
    state: () => initial,
    settled: async () => {
      calls.push("wait");
      return options.settlesTo ?? doc("clean");
    },
    ask: async () => {
      calls.push("ask");
      return options.choice ?? "cancel";
    },
    save: async () => {
      calls.push("save");
      return options.saves ?? true;
    },
    discard: async () => {
      calls.push("discard");
    },
  };
  return { deps, calls };
}

describe("closing with unsaved changes", () => {
  it("closes a clean project without asking", async () => {
    const { deps, calls } = fake(doc("clean"));
    expect(await confirmLeave(deps)).toBe(true);
    expect(calls).toEqual([]);
  });

  it("asks before closing an unsaved project, and Cancel keeps the window", async () => {
    const { deps, calls } = fake(doc("unsaved"), { choice: "cancel" });
    expect(await confirmLeave(deps)).toBe(false);
    expect(calls).toEqual(["ask"]);
  });

  it("Save closes only once the save succeeded", async () => {
    const saved = fake(doc("unsaved"), { choice: "save", saves: true });
    expect(await confirmLeave(saved.deps)).toBe(true);
    expect(saved.calls).toEqual(["ask", "save"]);
    const failed = fake(doc("unsaved"), { choice: "save", saves: false });
    expect(await confirmLeave(failed.deps)).toBe(false);
  });

  it("Don't save keeps a recovery copy, then closes", async () => {
    const { deps, calls } = fake(doc("unsaved"), { choice: "discard" });
    expect(await confirmLeave(deps)).toBe(true);
    expect(calls).toEqual(["ask", "discard"]);
  });

  it("waits for a save in flight instead of asking, and closes when it lands", async () => {
    const { deps, calls } = fake(doc("saving"), { settlesTo: doc("clean") });
    expect(await confirmLeave(deps)).toBe(true);
    expect(calls).toEqual(["wait"]);
  });

  it("asks after a save in flight fails", async () => {
    const { deps, calls } = fake(doc("saving"), {
      settlesTo: doc("unsaved"),
      choice: "cancel",
    });
    expect(await confirmLeave(deps)).toBe(false);
    expect(calls).toEqual(["wait", "ask"]);
  });
});

describe("switching projects", () => {
  const LINE: OpenTarget = { kind: "folder", path: "/work/line-2" };
  function switcher(
    initial: DocumentState,
    options: Parameters<typeof fake>[1] & { recovery?: boolean; recover?: boolean } = {},
  ) {
    const { deps, calls } = fake(initial, options);
    const opened: OpenTarget[] = [];
    return {
      calls,
      opened,
      deps: {
        ...deps,
        open: async (target: OpenTarget) => {
          calls.push("open");
          opened.push(target);
          return {
            dir: null,
            recoveryAvailable:
              options.recovery && target.kind === "folder" && !target.recover
                ? { savedAt: "2026-12-03T10:00:00.000Z" }
                : null,
          };
        },
        askRecover: async () => {
          calls.push("ask-recover");
          return options.recover ?? false;
        },
        reload: () => calls.push("reload"),
      },
    };
  }

  it("opens at once from a clean project", async () => {
    const s = switcher(doc("clean"));
    expect(await switchProject(s.deps, LINE)).toBe(true);
    expect(s.calls).toEqual(["open", "reload"]);
  });

  it("asks first when the project has unsaved changes, and Cancel opens nothing", async () => {
    const s = switcher(doc("unsaved"), { choice: "cancel" });
    expect(await switchProject(s.deps, { kind: "new", name: "Untitled" })).toBe(false);
    expect(s.calls).toEqual(["ask"]);
  });

  it("keeps a recovery copy before opening when the user does not save", async () => {
    const s = switcher(doc("unsaved"), { choice: "discard" });
    expect(await switchProject(s.deps, { kind: "sample", name: "warehouse" })).toBe(true);
    expect(s.calls).toEqual(["ask", "discard", "open", "reload"]);
  });

  it("opens nothing when Save fails or its folder picker is cancelled", async () => {
    const s = switcher(doc("unsaved"), { choice: "save", saves: false });
    expect(await switchProject(s.deps, LINE)).toBe(false);
    expect(s.calls).toEqual(["ask", "save"]);
  });

  it("waits for a save in flight instead of asking", async () => {
    const s = switcher(doc("saving"), { settlesTo: doc("clean") });
    expect(await switchProject(s.deps, LINE)).toBe(true);
    expect(s.calls).toEqual(["wait", "open", "reload"]);
  });

  it("offers a newer recovery copy of the folder it opens", async () => {
    const s = switcher(doc("clean"), { recovery: true, recover: true });
    await switchProject(s.deps, LINE);
    expect(s.calls).toEqual(["open", "ask-recover", "open", "reload"]);
    expect(s.opened[1]).toEqual({ ...LINE, recover: true });
  });
});
