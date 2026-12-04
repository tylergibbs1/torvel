import { Project, type ProjectInput } from "@torvel/contracts";
import { validateProject } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { REFERENCE_FIXTURES } from "../src/index.ts";
import { completedReplications, run } from "./helpers.ts";

const fixture = (id: string): ProjectInput => {
  const f = REFERENCE_FIXTURES.find((x) => x.id === id);
  if (f === undefined) throw new Error(`${id} fixture missing`);
  return f.project;
};

/** The fixture with its table's rows (and anything else in `model`) replaced. */
const withModel = (id: string, edit: (m: Record<string, unknown>) => void): ProjectInput => {
  const p = structuredClone(fixture(id)) as ProjectInput & { model: Record<string, unknown> };
  edit(p.model);
  return p;
};
const rowsOf = (m: Record<string, unknown>) =>
  ((m.tables as { rows: unknown[][] }[])[0] as { rows: unknown[][] }).rows;

const codes = (p: ProjectInput) =>
  validateProject(Project.parse(p)).issues.map((i) => [i.code, i.path?.join(".")]);

describe("rate-table arrivals", () => {
  it("arrive in each half hour as often as its rate says (thinning, Lewis and Shedler 1979)", () => {
    const p = withModel("nhpp-rate-table", () => {});
    const settings = {
      ...p.runSettings,
      horizon: { value: 100, unit: "h" as const },
      replications: 1,
      trace: { kind: "bounded" as const, maxEntries: 50_000 },
    };
    const [rep] = completedReplications(run({ ...p, runSettings: settings }));
    const arrivals = rep?.trace?.entries.filter((e) => e.kind === "arrive") ?? [];
    const firstHalf = arrivals.filter((e) => e.timeMs % 3_600_000 < 1_800_000).length;
    const secondHalf = arrivals.length - firstHalf;
    // Poisson counts: 100 × 30 = 3000 (sd 55) and 100 × 120 = 12000 (sd 110); within 4 sd.
    expect(Math.abs(firstHalf - 3000)).toBeLessThan(4 * 55);
    expect(Math.abs(secondHalf - 12_000)).toBeLessThan(4 * 110);
  });

  it("refuse periods out of order, a first period after 0, no positive rate and a short repeat", () => {
    const p = withModel("nhpp-rate-table", (m) => {
      (m.tables as { rows: unknown[][] }[])[0] = {
        ...(m.tables as object[])[0],
        rows: [
          [5, 0],
          [3, 0],
          [90, 0],
        ],
      } as never;
    });
    expect(codes(p)).toEqual(
      expect.arrayContaining([
        ["invalid_arrivals", "model.objects.0.arrivals.from"],
        ["invalid_arrivals", "model.objects.0.arrivals.rate"],
        ["invalid_arrivals", "model.objects.0.arrivals.repeat"],
      ]),
    );
  });
});

describe("trace arrivals", () => {
  it("refuse rows out of time order and a column of the wrong type", () => {
    const unsorted = withModel("trace-arrivals", (m) => {
      rowsOf(m).reverse();
    });
    expect(codes(unsorted)).toContainEqual(["invalid_arrivals", "model.objects.0.arrivals.at"]);
    const wrong = withModel("trace-arrivals", (m) => {
      const src = (m.objects as { arrivals: { at: string } }[])[0];
      if (src) src.arrivals.at = "sku";
    });
    expect(codes(wrong)).toContainEqual(["invalid_arrivals", "model.objects.0.arrivals.at"]);
  });

  it("refuse a missing table and an attribute the column cannot fill", () => {
    const missing = withModel("trace-arrivals", (m) => {
      m.tables = [];
    });
    expect(codes(missing)).toContainEqual(["unknown_reference", "model.objects.0.arrivals.table"]);
    const mistyped = withModel("trace-arrivals", (m) => {
      const src = (m.objects as { arrivals: { assign: { column: string }[] } }[])[0];
      const a = src?.arrivals.assign[0];
      if (a) a.column = "time";
    });
    expect(codes(mistyped)).toContainEqual([
      "attribute_mismatch",
      "model.objects.0.arrivals.assign.0.column",
    ]);
  });

  it("take no inputs", () => {
    const p = withModel("trace-arrivals", (m) => {
      (m.connections as unknown[]).push({ id: "back", from: "by_sku", to: "src" });
    });
    expect(codes(p).map(([c]) => c)).toContain("invalid_connection");
  });
});
