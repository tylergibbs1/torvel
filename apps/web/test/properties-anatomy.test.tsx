// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { FieldMessagesProvider, ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import {
  BLOCK_KINDS,
  BLOCK_LABEL,
  type BlockKind,
  type ModelDocument,
  objectId,
  type RunFrame,
} from "../src/data/types.ts";
import { en } from "../src/locales/en.gen.ts";
import { FIELD_MESSAGES } from "../src/locales/field-messages.ts";
import { addBlock } from "../src/state/document-ops.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { connectRunStream } from "../src/state/run-store.ts";
import { useUi } from "../src/state/ui-store.ts";
import { PropertiesPanel } from "../src/workspace/properties/PropertiesPanel.tsx";

/**
 * Every block kind's form, in every state Properties can be in, checked against the field-row
 * anatomy (docs/audits/states.md §3.1): rows are the only layout, one helper line per row, units
 * are units, invalid drafts are kept with a reason, and the live line shows only during a run.
 */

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

/** The sample plus one block of every kind, so every form renders from a real document. */
function everyKind(): { doc: ModelDocument; ids: Record<BlockKind, string> } {
  let doc = sampleDocument();
  const ids = {} as Record<BlockKind, string>;
  for (const kind of BLOCK_KINDS) {
    const added = addBlock(doc, kind, { x: 0, y: 0 });
    doc = added.doc;
    ids[kind] = added.id;
  }
  return { doc, ids };
}

const { doc, ids } = everyKind();

const UNITS = new Set<string>(
  Object.entries(en)
    .filter(([k]) => k.startsWith("unit."))
    .flatMap(([, v]) => (typeof v === "string" ? [v] : [])),
);
for (const time of ["ms", "s", "min", "h"]) UNITS.add(time);

let frame: RunFrame | null = null;
const listeners = new Set<(f: RunFrame | null) => void>();
const stop = connectRunStream({
  subscribeRun: (l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  subscribeLog: () => () => {},
});
afterAll(stop);

function emit(status: RunFrame["status"] | null) {
  frame =
    status === null
      ? null
      : ({
          status,
          ...(status === "failed" ? { failure: { reason: "engine", message: "boom" } } : {}),
          time: 60,
          speed: 100,
          events: 4,
          blocks: Object.fromEntries(
            Object.keys(doc.blocks).map((id) => [
              id,
              {
                state: "busy",
                contents: 1,
                queued: 0,
                inUse: 1,
                capacity: 1,
                stateTime: {},
                entered: 7,
              },
            ]),
          ),
          entities: [],
          kpis: {
            throughputPerHour: 1,
            wip: 1,
            meanCycleTimeMin: 2.5,
            utilization: 0.5,
            completed: 3,
            arrived: 4,
          },
        } as unknown as RunFrame);
  act(() => {
    for (const l of listeners) l(frame);
  });
}

function renderPanel(selection: readonly string[], document = doc) {
  const store = createModelStore({ project: sampleProject, document });
  act(() => useUi.getState().select(selection));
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

const CONTROLS =
  'input, [role="spinbutton"], [role="combobox"], [role="switch"], [role="group"] button, button[aria-pressed]';

function assertAnatomy(panel: HTMLElement, kind: string) {
  expect(panel.querySelectorAll('[data-slot="field-row"]').length, kind).toBeGreaterThan(0);
  for (const body of panel.querySelectorAll('[data-slot="collapsible-content"]')) {
    for (const control of body.querySelectorAll(CONTROLS)) {
      expect(
        control.closest('[data-slot="field-row"]'),
        `${kind}: control outside a row`,
      ).not.toBeNull();
    }
  }
  for (const row of panel.querySelectorAll('[data-slot="field-row"]')) {
    expect(row.querySelectorAll('[data-slot="field-help"]').length, kind).toBeLessThanOrEqual(1);
  }
  for (const unit of panel.querySelectorAll('[data-slot="unit"]')) {
    expect(UNITS, `${kind}: "${unit.textContent}" is not a unit`).toContain(unit.textContent);
  }
  for (const section of panel.querySelectorAll('[data-slot="section-title"]')) {
    expect(section.textContent, `${kind}: section repeats the kind`).not.toBe(
      BLOCK_LABEL[kind as BlockKind],
    );
  }
  expect(panel.textContent, kind).not.toMatch(/∞|unbounded/);
}

describe("Properties anatomy", () => {
  it.each(BLOCK_KINDS)("%s idle: rows only, real units, no live line", (kind) => {
    const { panel } = renderPanel([ids[kind]]);
    assertAnatomy(panel, kind);
    expect(panel.querySelector('[data-handle="props:live"]')).toBeNull();
    const header = within(panel).getByRole("banner");
    expect(header.textContent).toContain(BLOCK_LABEL[kind]);
  });

  it.each(BLOCK_KINDS)("%s running: same rows, a live line and the next-run notice", (kind) => {
    emit("running");
    const { panel } = renderPanel([ids[kind]]);
    assertAnatomy(panel, kind);
    const live = panel.querySelector('[data-handle="props:live"]');
    // A Sink's count lives in its form; every other kind's in the live line.
    const counts =
      kind === "sink" ? panel.querySelector('[data-handle="props:sink.exited:row"]') : live;
    expect(counts?.textContent).toContain("7");
    expect(live?.textContent).toContain(en["props.live.nextRun"]);
    emit(null);
  });

  it("shows a Sink only its own numbers, never the model-wide cycle time", () => {
    emit("running");
    const { panel } = renderPanel([ids.sink]);
    expect(panel.textContent).not.toContain("2.5");
    emit(null);
  });

  it("says a run failed and links to Console, without the next-run notice", () => {
    emit("failed");
    const { panel } = renderPanel([ids.processor]);
    const live = panel.querySelector('[data-handle="props:live"]');
    expect(live?.textContent).toContain(en["props.live.failed"]);
    expect(live?.textContent).not.toContain(en["props.live.nextRun"]);
    emit(null);
  });

  it("keeps an invalid number with its reason until Esc", () => {
    const { panel } = renderPanel([ids.processor]);
    const servers = panel.querySelector<HTMLInputElement>(
      '[data-handle="props:processor.servers"]',
    );
    if (!servers) throw new Error("no servers field");
    fireEvent.change(servers, { target: { value: "-3" } });
    fireEvent.blur(servers);
    expect(servers.value).toBe("-3");
    const row = servers.closest('[data-slot="field-row"]') as HTMLElement;
    expect(within(row).getByRole("alert").textContent).toBe("Whole number from 1 to 10000");
    fireEvent.keyDown(servers, { key: "Escape" });
    expect(servers.value).toBe("1");
    expect(within(row).queryByRole("alert")).toBeNull();
  });

  it.each([
    ["batch", "batch.size"],
    ["split", "split.copies"],
  ] as const)("%s refuses a count the contract refuses (1)", (kind, handle) => {
    const { panel } = renderPanel([ids[kind]]);
    const input = panel.querySelector<HTMLInputElement>(`[data-handle="props:${handle}"]`);
    if (!input) throw new Error(`no ${handle} field`);
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.blur(input);
    const row = input.closest('[data-slot="field-row"]') as HTMLElement;
    expect(within(row).getByRole("alert").textContent).toBe("Whole number, 2 or more");
  });

  it("keeps an invalid expression with the parser's first clause", () => {
    const { panel } = renderPanel([ids.processor]);
    const input = panel.querySelector<HTMLInputElement>(
      '[data-handle="props:processor.duration"] input',
    );
    if (!input) throw new Error("no duration field");
    fireEvent.change(input, { target: { value: "triangle(1, 2, 3)" } });
    fireEvent.blur(input);
    expect(input.value).toBe("triangle(1, 2, 3)");
    const row = input.closest('[data-slot="field-row"]') as HTMLElement;
    expect(within(row).getByRole("alert").textContent).toBe('Unknown distribution "triangle"');
  });

  it("renders a long name whole in the field, ellipsized by CSS, never clipped by scrolling", () => {
    const long = "Cutting station 3 — laser cell with a very long name";
    const id = objectId(ids.processor);
    const block = doc.blocks[id];
    if (!block) throw new Error("no block");
    const named = { ...doc, blocks: { ...doc.blocks, [id]: { ...block, name: long } } };
    const { panel } = renderPanel([id], named);
    const name = panel.querySelector<HTMLInputElement>('[data-handle="props:processor.name"]');
    expect(name?.value).toBe(long);
    expect(name?.className).toMatch(/\btruncate\b/);
  });

  it("binds model properties to the project's run settings", () => {
    const { panel } = renderPanel([]);
    const settings = sampleProject.runSettings;
    expect(panel.textContent).toContain(`${settings.horizon.value} ${settings.horizon.unit}`);
    expect(panel.textContent).toContain(String(settings.replications));
    for (const row of panel.querySelectorAll('[data-slot="field-row"]'))
      expect(row.getAttribute("data-state")).toBe("readOnly");
  });
});
