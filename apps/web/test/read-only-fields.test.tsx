// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { FieldMessagesProvider, ToastProvider, TooltipProvider } from "@torvel/ui";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sampleDocument, sampleProject } from "../src/data/mock/sample-line.ts";
import { BLOCK_KINDS, type BlockKind, type ModelDocument } from "../src/data/types.ts";
import { FIELD_MESSAGES } from "../src/locales/field-messages.ts";
import { addBlock } from "../src/state/document-ops.ts";
import { createModelStore, ModelStoreProvider } from "../src/state/model-store.ts";
import { useUi } from "../src/state/ui-store.ts";
import { PropertiesPanel } from "../src/workspace/properties/PropertiesPanel.tsx";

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

/** The frames the kit's read-only style takes off: `[data-slot="field-scope"] … [data-slot="x"]`. */
function neutralized(): Set<string> {
  const css = readFileSync(
    join(import.meta.dirname, "../../../packages/ui/src/styles.css"),
    "utf8",
  );
  const rule =
    /\[data-slot="field-scope"\]\s*:is\(([^)]*)\)\s*\{[^}]*background:\s*transparent/.exec(css);
  // It must sit at the top level: inside an @layer it loses to the controls' utility classes.
  const before = css.slice(0, rule?.index ?? 0);
  const depth = (before.match(/\{/g)?.length ?? 0) - (before.match(/\}/g)?.length ?? 0);
  if (depth !== 0) return new Set();
  return new Set([...(rule?.[1] ?? "").matchAll(/data-slot="([\w-]+)"/g)].map((m) => m[1] ?? ""));
}

/** The sample plus one block of every kind. */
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
const FRAMED = /\b(bg-control|shadow-field|shadow-control)\b/;

function framedInRows(selection: readonly string[]): string[] {
  act(() => useUi.getState().select(selection));
  const store = createModelStore({
    project: sampleProject,
    document: doc,
    access: { kind: "view", dir: "/p" },
  });
  const { container } = render(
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
  const scope = container.querySelector('[data-slot="field-scope"]');
  expect(scope, "the read-only scope marks its subtree").not.toBeNull();
  const out: string[] = [];
  for (const row of scope?.querySelectorAll('[data-slot="field-row"]') ?? []) {
    for (const el of row.querySelectorAll<HTMLElement>("*")) {
      if (!FRAMED.test(el.className)) continue;
      out.push(el.getAttribute("data-slot") ?? `${el.tagName.toLowerCase()}.${el.className}`);
    }
  }
  cleanup();
  return out;
}

describe("Properties fields in a read-only project", () => {
  it("look like values: every framed control in a row is one the read-only style unframes", () => {
    const allowed = neutralized();
    expect(allowed.size).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const selection of [[], ...Object.values(ids).map((id) => [id])])
      for (const slot of framedInRows(selection)) seen.add(slot);
    expect([...seen].filter((s) => !allowed.has(s))).toEqual([]);
    // The common controls do appear, so the check is not vacuous.
    expect(seen.has("input-group")).toBe(true);
  });
});
