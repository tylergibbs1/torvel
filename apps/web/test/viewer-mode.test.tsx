// @vitest-environment jsdom
import { render, renderHook, screen } from "@testing-library/react";
import { Button, Field, FieldScope, Input } from "@torvel/ui";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import type { ProjectAccess } from "../src/data/source.ts";
import { t } from "../src/locales/t.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { useCommands } from "../src/workspace/commands.tsx";

function commandsFor(access: ProjectAccess) {
  const store = createModelStore({ project: sampleProject, document: sampleDocument(), access });
  const { result, unmount } = renderHook(() => useCommands(), {
    wrapper: ({ children }) => createElement(ModelStoreProvider, { store, children }),
  });
  unmount();
  return result.current;
}

const VIEW: ProjectAccess = { kind: "view", dir: "/projects/line" };

describe("viewer mode", () => {
  it("turns every edit command off with the reason, and leaves the rest as they were", () => {
    const editing = commandsFor({ kind: "edit" });
    const viewing = commandsFor(VIEW);
    const edits = viewing.filter((c) => c.scope === "edit");
    expect(edits.map((c) => c.id)).toEqual(
      expect.arrayContaining(["edit.undo", "edit.delete", "edit.paste", "project.save"]),
    );
    for (const c of edits) {
      expect(c.enabled, c.id).toEqual({ ok: false, reason: t("viewer.editReason") });
    }
    for (const c of viewing.filter(
      (c) => c.scope !== "edit" && c.id !== "project.openForEditing",
    )) {
      expect(c.enabled, c.id).toEqual(editing.find((e) => e.id === c.id)?.enabled);
    }
  });

  it("offers Open for Editing only while viewing", () => {
    const find = (access: ProjectAccess, id: string) =>
      commandsFor(access).find((c) => c.id === id)?.enabled;
    expect(find({ kind: "edit" }, "project.openForEditing")).toEqual({
      ok: false,
      reason: t("viewer.alreadyEditing"),
    });
    // Viewing, it is as available as Open itself (which needs a project server).
    expect(find(VIEW, "project.openForEditing")).toEqual(find(VIEW, "project.open"));
  });

  it("disables the rows in a read-only scope and says why, keeping a row's own reason", () => {
    render(
      <FieldScope state={{ kind: "disabled", reason: "Read-only project" }}>
        <Field label="Capacity">
          <Input defaultValue="4" />
        </Field>
        <Field label="Name" state={{ kind: "readOnly", reason: "Set by the source" }}>
          Line
        </Field>
        <Button>Add shift</Button>
      </FieldScope>,
    );
    expect((screen.getByRole("textbox", { name: "Capacity" }) as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(screen.getByText("Read-only project")).toBeTruthy();
    expect(screen.getByText("Set by the source")).toBeTruthy();
    // Buttons stay focusable and carry the reason, rather than going silent.
    const add = screen.getByRole("button", { name: "Add shift" });
    expect(add.getAttribute("aria-disabled")).toBe("true");
    expect(add.getAttribute("aria-description")).toBe("Read-only project");
  });
});
