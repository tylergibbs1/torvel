import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT, err, GUI, ok, session } from "./helpers.ts";

async function project() {
  const s = session();
  await ok(s, "project.new", { name: "Floor" }, GUI);
  return s;
}

const aisles = {
  id: "aisles",
  name: "Aisles",
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 20, y: 0 },
  ],
  segments: [{ id: "main", kind: "path", from: "a", to: "b" }],
};

describe("space markup in the project", () => {
  it("is drawn with model.apply set_markup, shown in the diff and undone in one step", async () => {
    const s = await project();
    const out = await ok<{ diff: { entries: { collection: string; id: string }[] } }>(
      s,
      "model.apply",
      {
        expectedRevision: s.revision,
        ops: [
          {
            op: "set_markup",
            item: { kind: "level", level: { id: "mezz", name: "Mezzanine", elevation: 4 } },
          },
          { op: "set_markup", item: { kind: "network", network: aisles } },
          {
            op: "set_markup",
            item: {
              kind: "wall",
              wall: {
                id: "fire",
                points: [
                  { x: 10, y: -5 },
                  { x: 10, y: 5 },
                ],
              },
            },
          },
          {
            op: "set_markup",
            item: {
              kind: "area",
              area: {
                id: "dock",
                name: "Dock",
                level: "mezz",
                polygon: [
                  { x: 0, y: 0 },
                  { x: 4, y: 0 },
                  { x: 4, y: 4 },
                ],
                rule: { kind: "parking" },
              },
            },
          },
        ],
      },
    );
    expect(out.diff.entries.map((e) => `${e.collection} ${e.id}`).sort()).toEqual([
      "layout area:dock",
      "layout level:mezz",
      "layout network:aisles",
      "layout wall:fire",
    ]);
    const layout = s.requireDoc().files.layout;
    expect(layout.walls[0]?.thickness).toBe(0.2);
    expect(layout.networks[0]?.segments[0]).toMatchObject({ direction: "both", via: [] });

    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "remove_markup", kind: "wall", id: "fire" }],
    });
    expect(s.requireDoc().files.layout.walls).toEqual([]);
    await ok(s, "history.undo", { expectedRevision: s.revision });
    expect(s.requireDoc().files.layout.walls.map((w) => w.id)).toEqual(["fire"]);
  });

  it("refuses broken references and names them", async () => {
    const s = await project();
    const e = await err(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        {
          op: "set_markup",
          item: {
            kind: "network",
            network: {
              ...aisles,
              segments: [{ id: "main", kind: "path", from: "a", to: "nowhere" }],
            },
          },
        },
      ],
    });
    expect(e.message).toContain('No node "nowhere"');
    const gone = await err(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "remove_markup", kind: "level", id: "mezz" }],
    });
    expect(JSON.stringify(gone)).toContain('no level \\"mezz\\"');
  });

  it("imports a floor plan into the saved project's assets and scales it from two points", async () => {
    const s = await project();
    // A 1 x 1 PNG.
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const source = { kind: "bytes", name: "Ground Floor.PNG", base64: png };
    const unsaved = await err(s, "layout.import_underlay", {
      expectedRevision: s.revision,
      source,
    });
    expect(unsaved.message).toContain("Save the project first");

    const dir = mkdtempSync(join(tmpdir(), "torvel-plan-"));
    await ok(s, "project.save", { path: dir });
    const imported = await ok<{ underlay: { asset: string; metresPerUnit: number } }>(
      s,
      "layout.import_underlay",
      {
        expectedRevision: s.revision,
        source,
        scale: { from: { x: 100, y: 50 }, to: { x: 500, y: 50 }, metres: 20 },
      },
    );
    expect(imported.underlay).toMatchObject({ asset: "underlays/ground-ground-floor.png" });
    expect(imported.underlay.metresPerUnit).toBeCloseTo(0.05, 12);
    expect(readFileSync(join(dir, "assets", imported.underlay.asset)).toString("base64")).toBe(png);

    // Drawn 12 m apart at (2, 3) and (14, 3); really 30 m: 2.5 times larger about (2, 3).
    await ok(s, "layout.scale_underlay", {
      expectedRevision: s.revision,
      scale: { from: { x: 2, y: 3 }, to: { x: 14, y: 3 }, metres: 30 },
    });
    const u = s.requireDoc().files.layout.underlays[0];
    expect(u?.metresPerUnit).toBeCloseTo(0.125, 12);
    expect(u?.x).toBeCloseTo(2 - 2 * 2.5, 12);
    expect(u?.y).toBeCloseTo(3 - 3 * 2.5, 12);

    const image = await ok<{ mediaType: string; base64: string }>(s, "layout.underlay_image", {
      asset: imported.underlay.asset,
    });
    expect(image).toMatchObject({ mediaType: "image/png", base64: png });
    const agent = await err(s, "layout.underlay_image", { asset: imported.underlay.asset }, AGENT);
    expect(agent.code).toBe("permission_denied");
    await ok(s, "history.undo", { expectedRevision: s.revision });
    expect(s.requireDoc().files.layout.underlays[0]?.metresPerUnit).toBeCloseTo(0.05, 12);
  });

  it("refuses a plan that is not an image or a PDF, and a level that is not drawn", async () => {
    const s = await project();
    await ok(s, "project.save", { path: mkdtempSync(join(tmpdir(), "torvel-plan-")) });
    const notPlan = await err(s, "layout.import_underlay", {
      expectedRevision: s.revision,
      source: { kind: "bytes", name: "plan.svg", base64: "" },
    });
    expect(notPlan.message).toContain("PNG, JPEG or WebP image or a PDF");
    const noLevel = await err(s, "layout.import_underlay", {
      expectedRevision: s.revision,
      source: { kind: "bytes", name: "plan.pdf", base64: "" },
      level: "roof",
    });
    expect(noLevel.message).toContain('No level "roof"');
  });

  it("blocks walkers with the ground floor's walls", async () => {
    const s = await project();
    const hall = {
      walls: [],
      areas: [
        {
          id: "out",
          kind: "exit",
          polygon: [
            [18, 4],
            [20, 4],
            [20, 6],
            [18, 6],
          ],
        },
      ],
      sources: [
        {
          id: "in",
          polygon: [
            [1, 4],
            [3, 4],
            [3, 6],
            [1, 6],
          ],
          arrivals: { kind: "batch", count: 5 },
          route: ["out"],
        },
      ],
    };
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [{ op: "set_pedestrian_space", space: hall }],
    });
    const run = () =>
      ok<{ pedestrians: { exited: number } }>(s, "movement.run", {
        duration: { value: 1, unit: "min" },
      });
    expect((await run()).pedestrians.exited).toBe(5);
    // A wall all across the hall: nobody gets out.
    await ok(s, "model.apply", {
      expectedRevision: s.revision,
      ops: [
        {
          op: "set_markup",
          item: {
            kind: "wall",
            wall: {
              id: "w",
              points: [
                { x: 10, y: -50 },
                { x: 10, y: 50 },
              ],
            },
          },
        },
      ],
    });
    expect((await run()).pedestrians.exited).toBe(0);
  });
});
