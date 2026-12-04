// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Layout, Project, ViewerParameter } from "@torvel/contracts";
import { FieldMessagesProvider, ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import type { ServerFiles } from "../src/data/server/mapping/shared.ts";
import { documentToFiles } from "../src/data/server/mapping/to-project.ts";
import { type ProjectAccess, source } from "../src/data/source.ts";
import { BLOCK_KINDS, type BlockKind, type ModelDocument } from "../src/data/types.ts";
import type { ViewerParameterInput, ViewerRules } from "../src/data/viewer.ts";
import { FIELD_MESSAGES } from "../src/locales/field-messages.ts";
import { t } from "../src/locales/t.ts";
import { addBlock, connect } from "../src/state/document-ops.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { useUi } from "../src/state/ui-store.ts";
import { formFor } from "../src/workspace/properties/forms.tsx";
import { PropertiesPanel } from "../src/workspace/properties/PropertiesPanel.tsx";
import { undoStep } from "../src/workspace/server-undo.ts";
import { viewerTarget } from "../src/workspace/viewer/viewer-target.ts";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.getAnimations ??= () => [];
});

const empty: ServerFiles = {
  project: Project.parse({
    schemaVersion: 1,
    name: "Line",
    model: {},
    runSettings: { horizon: { value: 8, unit: "h" } },
  }),
  layout: Layout.parse({ schemaVersion: 1, units: "m" }),
};

/** The sample plus one block of `kind`, wired where a lone block would not save. */
function withOne(kind: BlockKind): { doc: ModelDocument; id: string } {
  const added = addBlock(sampleDocument(), kind, { x: 0, y: 0 });
  let doc = added.doc;
  if (kind === "router") {
    for (const port of ["outT", "outF"] as const) {
      const wired = connect(doc, added.id, port, "sink_exit");
      if (!wired.ok) throw new Error(wired.reason);
      doc = wired.doc;
    }
  }
  return { doc, id: added.id };
}

describe("Allow in viewer", () => {
  it("offers exactly the rows whose value the saved project holds as that number", () => {
    const offered: string[] = [];
    for (const kind of BLOCK_KINDS) {
      const { doc, id } = withOne(kind);
      const block = doc.blocks[id];
      const mapped = documentToFiles(doc, empty);
      // A lone block of some kinds does not save; those offer nothing anyway (no plain number).
      if (!block || !mapped.ok) continue;
      const object = mapped.files.project.model.objects.find((o) => o.id === id) as
        | Record<string, unknown>
        | undefined;
      for (const section of formFor(block))
        for (const field of section.fields) {
          const target = viewerTarget(field, block as never, doc, mapped.files.project);
          if (target === null) continue;
          offered.push(`${kind}.${field.id}`);
          expect(object?.[target.path[0]], `${kind}.${field.id}`).toBe(target.value);
        }
    }
    expect(offered).toContain("resourcePool.capacity");
    expect(offered).toContain("processor.servers");
    // A router's chance is stored inside its rule: a viewer path to it would not be a number.
    expect(offered).not.toContain("router.probabilityTrue");
  });
});

/** A server holding the sample's project, whose viewer parameters the fake commands edit. */
function fakeRules(refuse: string | null = null) {
  const mapped = documentToFiles(sampleDocument(), empty);
  if (!mapped.ok) throw new Error("sample does not map");
  let project: Project = mapped.files.project;
  let revision = 1;
  const history: Project[] = [];
  const commit = (next: Project) => {
    history[revision] = project;
    project = next;
    revision += 1;
    return revision;
  };
  const without = (id: string) => (project.viewerParameters ?? []).filter((p) => p.id !== id);
  const rules: ViewerRules = {
    project: async () => project,
    allow: vi.fn(async (input: ViewerParameterInput) => {
      if (refuse !== null) throw new Error(refuse);
      const parameter = ViewerParameter.parse(input);
      return commit({ ...project, viewerParameters: [...without(parameter.id), parameter] });
    }),
    disallow: vi.fn(async (id: string) => commit({ ...project, viewerParameters: without(id) })),
    revert: vi.fn(async (r: number) => commit(history[r - 1] ?? project)),
  };
  (source as { viewerRules: ViewerRules | null }).viewerRules = rules;
  return rules;
}

function renderPool(access: ProjectAccess = { kind: "edit" }) {
  act(() => useUi.getState().select(["pool_operators"]));
  const store = createModelStore({ project: sampleProject, document: sampleDocument(), access });
  render(
    <ModelStoreProvider store={store}>
      <TooltipProvider>
        <FieldMessagesProvider messages={FIELD_MESSAGES}>
          <ToastProvider>
            <PropertiesPanel />
          </ToastProvider>
        </FieldMessagesProvider>
      </TooltipProvider>
    </ModelStoreProvider>,
  );
  return store;
}

const HANDLE = "props:resourcePool.capacity:viewer";
const byHandle = (h: string) => document.querySelector<HTMLElement>(`[data-handle="${h}"]`);

describe("Allow in viewer in Properties", () => {
  afterEach(() => {
    cleanup();
    (source as { viewerRules: ViewerRules | null }).viewerRules = null;
    useUi.getState().select([]);
  });

  it("allows a field with bounds as one undoable step", async () => {
    const rules = fakeRules();
    const store = renderPool();
    const open = await screen.findByRole("button", { name: t("viewer.allow.add") });
    fireEvent.click(open);
    // A fresh range starts around the value now (capacity 2), with whole numbers.
    expect(screen.getByRole("spinbutton", { name: t("viewer.allow.min") })).toHaveProperty(
      "value",
      "1",
    );
    expect(screen.getByRole("spinbutton", { name: t("viewer.allow.max") })).toHaveProperty(
      "value",
      "4",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: t("viewer.allow.allow") }));
    });
    expect(rules.allow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "pool_operators_capacity",
        objectId: "pool_operators",
        path: ["capacity"],
        range: { kind: "number", min: 1, max: 4, integer: true },
      }),
    );
    await screen.findByText(t("viewer.allow.chip", { min: 1, max: 4 }));
    await act(() => undoStep(store, () => () => {}));
    expect(rules.revert).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByText(t("viewer.allow.chip", { min: 1, max: 4 }))).toBeNull(),
    );
  });

  it("will not save an empty name or bounds the wrong way round", async () => {
    const rules = fakeRules();
    renderPool();
    fireEvent.click(await screen.findByRole("button", { name: t("viewer.allow.add") }));
    fireEvent.change(byHandle(`${HANDLE}:label`) as HTMLElement, { target: { value: " " } });
    expect(screen.getByText(t("viewer.allow.needsLabel"))).toBeTruthy();
    const allow = screen.getByRole("button", { name: t("viewer.allow.allow") });
    expect(allow.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(allow);
    expect(rules.allow).not.toHaveBeenCalled();
  });

  it("shows why the server refused, and keeps the popover open", async () => {
    fakeRules("Capacity: the model rejects 0");
    renderPool();
    fireEvent.click(await screen.findByRole("button", { name: t("viewer.allow.add") }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: t("viewer.allow.allow") }));
    });
    expect((await screen.findByRole("alert")).textContent).toContain("rejects 0");
  });

  it("updates or stops an allowed field from its chip", async () => {
    const rules = fakeRules();
    const store = renderPool();
    fireEvent.click(await screen.findByRole("button", { name: t("viewer.allow.add") }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: t("viewer.allow.allow") }));
    });
    fireEvent.click(await screen.findByText(t("viewer.allow.chip", { min: 1, max: 4 })));
    expect(screen.getByRole("button", { name: t("viewer.allow.update") })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: t("viewer.allow.stop") }));
    });
    expect(rules.disallow).toHaveBeenCalledWith("pool_operators_capacity");
    await screen.findByRole("button", { name: t("viewer.allow.add") });
    expect(store.getState().history.past.length).toBe(2);
  });

  it("read-only, leaves an allowed field's bounds to What-if parameters", async () => {
    const rules = fakeRules();
    await rules.allow({
      id: "operators",
      label: "Operators",
      objectId: "pool_operators",
      path: ["capacity"],
      range: { kind: "number", min: 1, max: 6, integer: true },
    });
    renderPool({ kind: "view", dir: "/p" });
    await screen.findByText(t("props.title"), { exact: false }).catch(() => null);
    await act(async () => {});
    expect(screen.queryByText(t("viewer.allow.chip", { min: 1, max: 6 }))).toBeNull();
    expect(screen.queryByRole("button", { name: t("viewer.allow.add") })).toBeNull();
  });
});
