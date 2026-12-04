import { describe, expect, it } from "vitest";
import { preselect, type RankedEntry, rankEntries } from "../src/workspace/palette-rank.ts";

/** The ⌘K catalogue for the production-line sample, as the palette builds it. */
const ENTRIES: readonly RankedEntry[] = [
  ...[
    "Run model",
    "Step",
    "Stop",
    "Save",
    "Undo",
    "Redo",
    "Duplicate",
    "Rename",
    "Delete selection",
    "Insert block…",
    "Select all",
    "Keyboard shortcuts",
    "Toggle light and dark",
    "Settings…",
    "Copy",
    "Paste",
    "Cut",
    "Toggle Properties",
  ].map((label) => ({ id: `cmd:${label}`, group: "actions" as const, label, enabled: true })),
  ...[
    ["Raw material arrivals", "Source"],
    ["Raw stock", "Queue"],
    ["Cutting", "Service"],
    ["Assembly buffer", "Queue"],
    ["Assembly", "Service"],
    ["Inspection", "Delay"],
    ["Quality decision", "Select Output"],
    ["Rework", "Delay"],
    ["Shipped", "Sink"],
    ["Scrap", "Sink"],
  ].map(([label = "", hint = ""]) => ({
    id: `obj:${label}`,
    group: "objects" as const,
    label,
    hint,
    enabled: true,
  })),
  ...["Source", "Sink", "Queue", "Delay", "Service", "Select Output", "ResourcePool"].map(
    (kind) => ({
      id: `add:${kind}`,
      group: "add" as const,
      label: `Add ${kind}`,
      enabled: true,
    }),
  ),
];

const first = (query: string, entries = ENTRIES) =>
  rankEntries(entries, query).flatMap((g) => g.items)[0]?.label;

describe("⌘K ranking", () => {
  // Regression: "cut" preselected Keyboard shortcuts (s-hort-CUT-s) over the block Cutting.
  it.each([
    ["cut", "Cut"],
    ["cutt", "Cutting"],
    ["redo", "Redo"],
    ["run", "Run model"],
    ["raw", "Raw material arrivals"],
    ["raw st", "Raw stock"],
    ["que", "Add Queue"],
    ["short", "Keyboard shortcuts"],
    ["ship", "Shipped"],
    ["insp", "Inspection"],
    ["setti", "Settings…"],
    ["rwk", "Rework"],
  ])("%s → %s", (query, label) => {
    expect(first(query)).toBe(label);
  });

  it("ranks an object name's prefix above a command that only contains the letters", () => {
    const withoutCut = ENTRIES.filter((e) => e.label !== "Cut");
    expect(first("cut", withoutCut)).toBe("Cutting");
  });

  it("never matches a hint by scattered letters", () => {
    const labels = rankEntries(ENTRIES, "cut").flatMap((g) => g.items.map((e) => e.label));
    expect(labels).not.toContain("Quality decision");
  });

  it("matches the hint only to break ties, never to beat a label match", () => {
    // "Queue" is the hint of Raw stock; the Add Queue label still wins.
    expect(first("queue")).toBe("Add Queue");
  });

  it("lists groups in order of their best match, so the top result is the preselected one", () => {
    expect(rankEntries(ENTRIES, "cutt").map((g) => g.group)[0]).toBe("objects");
    expect(rankEntries(ENTRIES, "run").map((g) => g.group)[0]).toBe("actions");
  });

  it("puts an enabled match above a disabled one of the same strength", () => {
    const entries = ENTRIES.map((e) => (e.label === "Redo" ? { ...e, enabled: false } : e));
    expect(first("re", entries)).not.toBe("Redo");
  });

  it("keeps the catalogue order for an empty query", () => {
    expect(rankEntries(ENTRIES, "").map((g) => g.group)).toEqual(["actions", "objects", "add"]);
    expect(first("")).toBe("Run model");
  });

  // Regression: Enter on "cut" opened Keyboard shortcuts. With nothing selected, Cut is disabled,
  // so Enter must land on the block Cutting.
  it("preselects the best enabled match", () => {
    const entries = ENTRIES.map((e) => (e.label === "Cut" ? { ...e, enabled: false } : e));
    expect(preselect(rankEntries(entries, "cut"))).toBe("obj:Cutting");
    expect(preselect(rankEntries(ENTRIES, "short"))).toBe("cmd:Keyboard shortcuts");
  });
});
