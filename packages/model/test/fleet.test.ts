import { Layout, Model } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { validateModel } from "../src/index.ts";

const BOX = { width: 2, depth: 2, height: 1 };
const at = (x: number, y = 0) => ({ x, y, size: BOX });

const model = (objects: object[], connections: object[]): Model =>
  Model.parse({
    entityTypes: [{ id: "part", name: "Part" }],
    objects,
    connections,
  });

const FLEET = {
  kind: "fleet",
  id: "agvs",
  name: "AGVs",
  vehicles: 2,
  vehicle: { kind: "preset", preset: "agv" },
};
const LINE = [
  {
    kind: "source",
    id: "src",
    name: "In",
    entityType: "part",
    interarrival: { kind: "constant", value: 60, unit: "s" },
  },
  { kind: "fleetTransport", id: "carry", name: "Carry", fleet: "agvs" },
  { kind: "sink", id: "out", name: "Out" },
];
const CHAIN = [
  { id: "c1", from: "src", to: "carry" },
  { id: "c2", from: "carry", to: "out" },
];
const PLACED = Layout.parse({
  schemaVersion: 2,
  units: "m",
  objects: { agvs: at(0), src: at(10), out: at(20) },
});

const codes = (m: Model, layout?: Layout) =>
  validateModel(m, layout)
    .filter((i) => i.severity === "error")
    .map((i) => [i.code, i.objectId]);

describe("fleet validation", () => {
  it("accepts a placed fleet with free guidance and its transport", () => {
    expect(codes(model([FLEET, ...LINE], CHAIN), PLACED)).toEqual([]);
  });

  it("needs a floor plan, and every place it serves placed", () => {
    expect(codes(model([FLEET, ...LINE], CHAIN))).toEqual([["invalid_fleet", "agvs"]]);
    const unplaced = Layout.parse({ schemaVersion: 2, units: "m", objects: { agvs: at(0) } });
    expect(codes(model([FLEET, ...LINE], CHAIN), unplaced)).toEqual([["invalid_fleet", "agvs"]]);
  });

  it("refuses a transport whose fleet is not a fleet", () => {
    const wrong = LINE.map((o) => (o.kind === "fleetTransport" ? { ...o, fleet: "src" } : o));
    expect(codes(model([FLEET, ...wrong], CHAIN), PLACED)).toContainEqual([
      "unknown_reference",
      "carry",
    ]);
  });

  it("refuses connections to a fleet: it holds vehicles, not entities", () => {
    const issues = codes(
      model([FLEET, ...LINE], [...CHAIN, { id: "c3", from: "src", to: "agvs" }]),
      PLACED,
    );
    expect(issues).toContainEqual(["invalid_connection", "src"]);
  });

  it("needs a network joining every place under network guidance", () => {
    const guided = { ...FLEET, guidance: { kind: "network" } };
    expect(codes(model([guided, ...LINE], CHAIN), PLACED)).toEqual([["no_route", "agvs"]]);
  });

  it("needs a number attribute on every entity type to dispatch by priority", () => {
    const ranked = { ...FLEET, dispatch: { kind: "priority", priority: { attribute: "rush" } } };
    expect(codes(model([ranked, ...LINE], CHAIN), PLACED)).toEqual([
      ["attribute_mismatch", "agvs"],
    ]);
  });

  it("types a dispatch expression as a number", () => {
    const byText = { ...FLEET, dispatch: { kind: "expression", expr: '"soon"' } };
    expect(codes(model([byText, ...LINE], CHAIN), PLACED)).toEqual([
      ["invalid_expression", "agvs"],
    ]);
  });

  it("refuses a battery whose recharge level is not below its charge target", () => {
    const parsed = Model.safeParse({
      objects: [
        { ...FLEET, battery: { usePerKm: 5, chargeRate: 50, rechargeBelow: 95, chargeTo: 90 } },
      ],
    });
    expect(parsed.success).toBe(false);
  });
});
