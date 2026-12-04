// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { Table } from "@torvel/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import type { ProjectAccess } from "../src/data/source.ts";
import { t } from "../src/locales/t.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { useUi } from "../src/state/ui-store.ts";
import { TableEditor } from "../src/workspace/data/TableEditor.tsx";

const RATES = Table.parse({
  id: "rates",
  name: "Rates",
  columns: [{ name: "rate", type: "number" }],
  rows: [[60]],
});

function open(access: ProjectAccess) {
  const store = createModelStore({
    project: sampleProject,
    document: { ...sampleDocument(), tables: [RATES] },
    access,
  });
  useUi.getState().openTable("rates");
  render(
    <ModelStoreProvider store={store}>
      <TableEditor />
    </ModelStoreProvider>,
  );
}

afterEach(() => useUi.getState().closeModal());

describe("table editor in a read-only project", () => {
  it("shows the cells read-only, says why, and offers nothing that would change the table", () => {
    open({ kind: "view", dir: "/projects/line" });
    expect(screen.getByText(t("viewer.editReason"))).toBeTruthy();
    const cell = screen.getByRole("textbox", {
      name: t("table.cellAt", { row: 1, column: "rate" }),
    });
    expect((cell as HTMLInputElement).readOnly).toBe(true);
    for (const name of [t("table.addRow"), t("table.import"), t("table.delete")])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("button", { name: t("table.removeRow", { row: 1 }) })).toBeNull();
  });

  it("edits as usual when the project is open for editing", () => {
    open({ kind: "edit" });
    const cell = screen.getByRole("textbox", {
      name: t("table.cellAt", { row: 1, column: "rate" }),
    });
    expect((cell as HTMLInputElement).readOnly).toBe(false);
    expect(screen.getByRole("button", { name: t("table.addRow") })).toBeTruthy();
  });
});
