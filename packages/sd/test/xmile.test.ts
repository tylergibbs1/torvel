import { describe, expect, it } from "vitest";
import { exportXmile, importXmile, SdModel } from "../src/index.ts";
import { bass, series, sir } from "./models.ts";

/** An invented inventory model written by hand in XMILE 1.0. */
const HAND_WRITTEN = `<?xml version="1.0" encoding="utf-8"?>
<!-- invented for Torvel's tests -->
<xmile version="1.0" xmlns="http://docs.oasis-open.org/xmile/ns/XMILE/v1.0">
  <header><vendor>Torvel tests</vendor><product version="1">hand</product><name>Shop &amp; store</name></header>
  <sim_specs method="Euler" time_units="Weeks">
    <start>0</start><stop>4</stop><dt reciprocal="true">2</dt>
  </sim_specs>
  <model>
    <variables>
      <stock name="Shelf Stock">
        <eqn>100</eqn>
        <inflow>Deliveries</inflow>
        <outflow>Sales</outflow>
        <units>units</units>
      </stock>
      <flow name="Deliveries"><eqn>"weekly order"</eqn><units>units/week</units></flow>
      <flow name="Sales"><eqn>demand_effect(shelf_stock) * 10</eqn><units>units/week</units></flow>
      <aux name="weekly order"><eqn>5</eqn><units>units/week</units></aux>
      <gf name="demand effect">
        <xscale min="0" max="200"/>
        <ypts>0, 1, 1.5</ypts>
      </gf>
    </variables>
    <views><view><stock name="Shelf Stock" x="1" y="2"/></view></views>
  </model>
</xmile>`;

describe("XMILE import", () => {
  it("reads a hand-written document, mapping names and the graphical function", () => {
    const r = importXmile(HAND_WRITTEN);
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    expect(r.model.name).toBe("Shop & store");
    expect(r.model.time).toEqual({ start: 0, stop: 4, dt: 0.5, units: "Weeks" });
    expect(r.model.stocks[0]).toMatchObject({ name: "Shelf_Stock", inflows: ["Deliveries"] });
    expect(r.model.parameters).toEqual([{ name: "weekly_order", value: 5, units: "units/week" }]);
    expect(r.model.lookups[0]?.points).toEqual([
      [0, 0],
      [100, 1],
      [200, 1.5],
    ]);
    // Hand calculation, Euler dt 0.5: stock 100 → effect 1 → sales 10/wk, deliveries 5/wk,
    // so the stock falls 2.5 per step while the lookup slope is 1/100 below 100:
    // s1 = 97.5; sales = 9.75; s2 = 97.5 + 0.5·(5 − 9.75) = 95.125.
    const run = series(r.model, { outputs: ["shelf stock"] });
    expect(run.series.Shelf_Stock?.slice(0, 3)).toEqual([100, 97.5, 95.125]);
  });

  it("refuses arrays, conveyors and broken XML with an issue, not an exception", () => {
    const arrays = HAND_WRITTEN.replace(
      "<eqn>100</eqn>",
      "<dimensions><dim name='x'/></dimensions><eqn>100</eqn>",
    );
    expect(importXmile(arrays)).toMatchObject({ ok: false, issues: [{ code: "xmile" }] });
    const conveyor = HAND_WRITTEN.replace("<units>units</units>", "<conveyor/>");
    expect(importXmile(conveyor)).toMatchObject({
      ok: false,
      issues: [{ message: "conveyor stocks are not supported" }],
    });
    expect(importXmile("<xmile><model>")).toMatchObject({ ok: false, issues: [{ code: "xmile" }] });
    expect(importXmile('<!DOCTYPE x [<!ENTITY a "b">]><xmile/>')).toMatchObject({
      ok: false,
      issues: [{ message: expect.stringContaining("DTDs") }],
    });
  });
});

describe("XMILE export", () => {
  it.each([
    ["SIR", sir(0.25)],
    ["Bass", bass(0.25)],
  ])("round-trips the %s model and its results", (_name, input) => {
    const model = SdModel.parse(input);
    const back = importXmile(exportXmile(model, "0.1.0"));
    if (!back.ok) throw new Error(JSON.stringify(back.issues));
    expect(back.model).toEqual(model);
    expect(series(back.model).final).toEqual(series(model).final);
  });

  it("round-trips lookups, delays and escaped text", () => {
    const model = SdModel.parse({
      name: "a < b & c",
      time: { start: 1, stop: 3, dt: 0.25, units: "month" },
      method: "rk4",
      auxes: [
        { name: "x", equation: "DELAY3(TIME, 1) * 2", doc: 'says "hi" & <bye>' },
        {
          name: "y",
          equation: "x",
          lookup: {
            points: [
              [0, 1],
              [5, 2],
            ],
            extrapolate: true,
          },
        },
      ],
      lookups: [
        {
          name: "t",
          points: [
            [0, 0],
            [1, 1],
          ],
          units: "Dmnl",
        },
      ],
    });
    const back = importXmile(exportXmile(model, "0.1.0"));
    expect(back.ok && back.model).toEqual(model);
  });
});
