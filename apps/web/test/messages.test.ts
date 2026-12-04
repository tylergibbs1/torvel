import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergeCatalog, readPending, renderMessages } from "../scripts/gen-messages.ts";
import { en } from "../src/locales/en.gen.ts";
import { catalogProblems, t } from "../src/locales/t.ts";

describe("t() plurals", () => {
  // Regression: the scenario select read "1 changes" and the Run tooltip "1 errors".
  it("picks the singular form for a count of 1 and the plural otherwise", () => {
    expect(t("scenario.changes", { count: 1 })).toBe("1 change");
    expect(t("scenario.changes", { count: 3 })).toBe("3 changes");
    expect(t("run.blockedReason", { count: 1 })).toBe("1 error in Problems blocks the run");
    expect(t("run.blockedReason", { count: 2 })).toBe("2 errors in Problems block the run");
  });

  it("refuses at compile time a count message called without its count", () => {
    // @ts-expect-error a plural message needs `count`
    expect(() => t("scenario.changes", { n: 1 })).toBeTypeOf("function");
  });
});

describe("message catalog", () => {
  it("en.gen.ts mirrors a sorted en.json (run scripts/gen-messages.ts after editing)", () => {
    const raw = readFileSync(new URL("../src/locales/en.json", import.meta.url), "utf8");
    const json = JSON.parse(raw) as Record<string, unknown>;
    const keys = Object.keys(json);
    expect(keys).toEqual([...keys].sort());
    expect(en).toEqual(mergeCatalog(json, readPending()).catalog);
    expect(renderMessages(raw)).toContain("as const");
  });

  it("merges pending files and refuses a key defined twice", () => {
    const merged = mergeCatalog({ b: "B" }, [["pending/x.json", { a: "A" }]]);
    expect(merged).toEqual({ catalog: { a: "A", b: "B" }, problems: [] });
    expect(Object.keys(merged.catalog)).toEqual(["a", "b"]);
    expect(
      mergeCatalog({ a: "A" }, [
        ["pending/x.json", { a: "again", c: "C" }],
        ["pending/y.json", { c: "twice" }],
      ]).problems,
    ).toEqual([
      'pending/x.json: "a" is already defined in en.json; keep one.',
      'pending/y.json: "c" is already defined in pending/x.json; keep one.',
    ]);
    expect(() => renderMessages('{"a":"A"}', [["pending/x.json", { a: "B" }]])).toThrow(
      /already defined/,
    );
  });

  it("gives every counted message plural forms, so no count reads '1 changes'", () => {
    expect(catalogProblems(en)).toEqual([]);
  });

  it("flags the shapes that read wrong for a count of 1", () => {
    expect(catalogProblems({ a: "{count} changes" })).toEqual([
      "a: {count} needs { one, other } forms",
    ]);
    expect(catalogProblems({ b: "Fix {n} errors" })).toEqual([
      "b: a number before a plural noun needs { one, other } forms with {count}",
    ]);
    expect(catalogProblems({ c: { one: "1 change", other: "changes" } })).toEqual([
      "c: the other form must show {count}",
    ]);
    expect(catalogProblems({ d: { one: "{count} change", other: "{count} {x} changes" } })).toEqual(
      ["d: one and other must use the same placeholders"],
    );
    expect(catalogProblems({ e: "{n} m/s", f: "Snap {n} m", g: "{n}%" })).toEqual([]);
  });
});
