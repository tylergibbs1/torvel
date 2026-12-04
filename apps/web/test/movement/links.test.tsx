// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { loadSample } from "@torvel/fixtures";
import { FieldMessagesProvider, ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sampleProject } from "../../src/data/mock/sample-line.ts";
import { filesToDocument } from "../../src/data/server/mapping/to-document.ts";
import type { ModelDocument } from "../../src/data/types.ts";
import { FIELD_MESSAGES } from "../../src/locales/field-messages.ts";
import { createModelStore, ModelStoreProvider } from "../../src/state/model-store.ts";
import { useUi } from "../../src/state/ui-store.ts";
import { useDynamics } from "../../src/workspace/dynamics/store.ts";
import { linkedTo, linkTargets, withLink } from "../../src/workspace/movement/links.ts";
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
  useDynamics.setState({ load: { kind: "offline" } });
});

const site = loadSample("site-entrance");
const shift = loadSample("shift-change");
const siteDoc = filesToDocument(site);
const shiftDoc = filesToDocument(shift);

describe("process links of drawn items", () => {
  const couplings = site.dynamics.model.couplings;

  it("reads the sample's links by the item they hang on", () => {
    expect(linkedTo(couplings, { kind: "vehicleArrivals", road: "site-in" })).toBe("src_trucks");
    expect(linkedTo(couplings, { kind: "vehicleDepartures", vehicles: "outbound-trucks" })).toBe(
      "sink_away",
    );
    expect(linkedTo(couplings, { kind: "vehicleArrivals", road: "east-in" })).toBeNull();
  });

  it("replaces one link, removes it, and keeps every other coupling in order", () => {
    const moved = withLink(couplings, { kind: "vehicleArrivals", road: "site-in" }, "q_yard");
    expect(moved).toEqual([
      couplings[1],
      { kind: "vehicleArrivals", road: "site-in", source: "q_yard" },
    ]);
    expect(withLink(couplings, { kind: "vehicleArrivals", road: "site-in" }, null)).toEqual([
      couplings[1],
    ]);
  });

  it("offers only process objects of the kind the link names", () => {
    expect(linkTargets(siteDoc, { kind: "vehicleArrivals", road: "site-in" })).toEqual([
      { value: "src_trucks", label: "Trucks" },
    ]);
    expect(linkTargets(siteDoc, { kind: "vehicleDepartures", vehicles: "x" })).toEqual([
      { value: "sink_away", label: "Departed" },
    ]);
    expect(linkTargets(shiftDoc, { kind: "walkerStaff", walkers: "arriving" })).toEqual([
      { value: "pool_crew", label: "Shift crew" },
    ]);
  });
});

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
  return screen.getByRole("complementary", { name: "Properties" });
}

describe("the process link row", () => {
  it("says why it cannot link without the server", () => {
    const panel = renderPanel(siteDoc, "mv:road:site-in");
    const link = within(panel).getByRole("combobox", { name: "Vehicles leaving here enter at" });
    expect(link).toHaveProperty("disabled", true);
    expect(panel.textContent).toContain("Links need the Torvel server");
  });

  it("shows the stored link, and the service time the process now sets", () => {
    const couplings = [
      { kind: "walkerService" as const, area: "turnstiles", source: "src_parts" as never },
    ];
    useDynamics.setState({
      load: {
        kind: "ready",
        state: { revision: 1, document: { ...shift.dynamics, model: { couplings } }, issues: [] },
      },
    });
    const panel = renderPanel(shiftDoc, "mv:area:turnstiles");
    const link = within(panel).getByRole("combobox", { name: "Served by the process at" });
    expect(link.textContent).toContain("Kits");
    expect(panel.textContent).toContain("The process sets it in hybrid runs");
  });

  it("is offered on a road only where vehicle routes end", () => {
    const panel = renderPanel(siteDoc, "mv:road:east-in");
    expect(
      within(panel).queryByRole("combobox", { name: "Vehicles leaving here enter at" }),
    ).toBeNull();
  });
});
