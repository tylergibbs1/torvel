// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { loadSample } from "@torvel/fixtures";
import { FieldMessagesProvider, ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sampleProject } from "../../src/data/mock/sample-line.ts";
import { filesToDocument } from "../../src/data/server/mapping/to-document.ts";
import type { ModelDocument } from "../../src/data/types.ts";
import { en } from "../../src/locales/en.gen.ts";
import { FIELD_MESSAGES } from "../../src/locales/field-messages.ts";
import { createModelStore, ModelStoreProvider } from "../../src/state/model-store.ts";
import { useUi } from "../../src/state/ui-store.ts";
import { ObjectList } from "../../src/workspace/canvas/ObjectList.tsx";
import { PropertiesPanel } from "../../src/workspace/properties/PropertiesPanel.tsx";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  useUi.getState().select([]);
});

const shift = filesToDocument(loadSample("shift-change"));
const site = filesToDocument(loadSample("site-entrance"));

function renderPanel(document: ModelDocument, id: string) {
  const store = createModelStore({ project: sampleProject, document });
  act(() => useUi.getState().select([id]));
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
  return { panel: screen.getByRole("complementary", { name: "Properties" }), store };
}

const UNITS = new Set<string>(
  Object.entries(en).flatMap(([k, v]) =>
    k.startsWith("unit.") && typeof v === "string" ? [v] : [],
  ),
);
for (const time of ["ms", "s", "min", "h"]) UNITS.add(time);
const CONTROLS =
  'input, [role="spinbutton"], [role="combobox"], [role="switch"], [role="group"] button';

describe("movement properties", () => {
  it.each([
    [shift, "mv:wall:1", "Wall"],
    [shift, "mv:area:turnstiles", "Area"],
    [shift, "mv:area:lockers", "Area"],
    [shift, "mv:walkers:arriving", "Walker arrivals"],
    [shift, "mv:counter:entrance", "Counter line"],
    [site, "mv:road:site-out", "Road"],
    [site, "mv:road:east-in", "Road"],
    [site, "mv:signal:junction", "Traffic signal"],
  ] as const)("%#: %s keeps controls in rows with real units", (doc, id, kind) => {
    const { panel } = renderPanel(doc, id);
    expect(within(panel).getByRole("banner").textContent).toContain(kind);
    for (const control of panel.querySelectorAll(CONTROLS))
      expect(control.closest('[data-slot="field-row"]'), id).not.toBeNull();
    for (const unit of panel.querySelectorAll('[data-slot="unit"]'))
      expect(UNITS, `${id}: "${unit.textContent}"`).toContain(unit.textContent);
  });

  it("edits the junction's phase plan as one undo step each", () => {
    const { panel, store } = renderPanel(site, "mv:signal:junction");
    const signal = () => store.getState().history.present.movement.traffic?.signals[0];
    expect(signal()?.phases).toHaveLength(2);
    fireEvent.click(within(panel).getByText("Add phase"));
    expect(signal()?.phases).toHaveLength(3);
    // Give site-out green in the first phase too.
    fireEvent.click(within(panel).getByRole("switch", { name: "site-out gets green in phase 1" }));
    expect(signal()?.phases[0]?.roads).toEqual(["east-in", "west-in", "site-out"]);
    act(() => store.getState().undo());
    expect(signal()?.phases[0]?.roads).toEqual(["east-in", "west-in"]);
    expect(signal()?.phases).toHaveLength(3);
  });
});

describe("the plan's object list", () => {
  it("names drawn walls, areas, roads and signals so a screen reader can select them", () => {
    const store = createModelStore({ project: sampleProject, document: site });
    render(
      <ModelStoreProvider store={store}>
        <ObjectList canvas="plan" doc={site} />
      </ModelStoreProvider>,
    );
    fireEvent.click(screen.getByRole("option", { name: "junction, Traffic signal" }));
    expect(useUi.getState().selection).toEqual(["mv:signal:junction"]);
  });
});
