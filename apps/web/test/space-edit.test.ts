/**
 * Drawing space markup on Layout: the gestures as pure steps, the edits they make, and that
 * what they draw routes the way the engine reads it.
 */
import {
  emptyLayout,
  Layout,
  type LevelId,
  type SpaceMarkup,
  withBoundPaths,
} from "@torvel/contracts";
import { Router, spotOf } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { sampleDocument } from "../src/data/mock/sample-line.ts";
import { finish, press, release } from "../src/workspace/layout/space/draw.ts";
import {
  addAisle,
  addLevel,
  addLift,
  parseSpaceRef,
  removeSpace,
  type SpaceEdit,
  spaceRefId,
} from "../src/workspace/layout/space/edit.ts";
import { hitSpace, segmentsOn } from "../src/workspace/layout/space/hit.ts";
import { onLevel } from "../src/workspace/layout/space/levels.ts";

const SMALL = { width: 0.5, depth: 0.5, height: 1 };
const empty = (): SpaceMarkup => emptyLayout();
const ok = (e: SpaceEdit) => {
  if (!e.ok) throw new Error(e.problem);
  return e;
};
const drawing = (space: SpaceMarkup, level: LevelId | null = null) => ({
  space,
  level,
  areaName: () => "Area",
});

describe("space markup edits", () => {
  it("joins aisles drawn end to end at one node and routes along them", () => {
    const a = ok(
      addAisle(
        empty(),
        null,
        [
          [0, 0],
          [10, 0],
        ],
        false,
      ),
    );
    const b = ok(
      addAisle(
        a.space,
        null,
        [
          [10, 0],
          [10, 5],
        ],
        false,
      ),
    );
    const net = b.space.networks[0];
    expect(net?.nodes.map((n) => n.id)).toEqual(["n_1", "n_2", "n_3"]);
    expect(net?.segments.map((s) => [s.id, s.from, s.to])).toEqual([
      ["aisle_1", "n_1", "n_2"],
      ["aisle_2", "n_2", "n_3"],
    ]);
    const router = new Router(Layout.parse({ ...emptyLayout(), ...b.space }));
    const at = (x: number, y: number) => spotOf({ x, y, rotation: 0, size: SMALL });
    expect(router.way("networks", at(0, 0), at(10, 5))?.metres).toBeCloseTo(15, 9);
  });

  it("adds a lift only below another level, from the level shown up to the next", () => {
    const at: [number, number] = [4, 4];
    expect(addLift(empty(), null, at)).toEqual({ ok: false, problem: "noLevelAbove" });
    const one = addLevel(empty(), (n) => `Level ${n}`);
    const two = addLevel(one.space, (n) => `Level ${n}`);
    expect(two.level.elevation).toBe(8);
    const lift = ok(addLift(two.space, null, at));
    const net = lift.space.networks[0];
    expect(net?.nodes.map((n) => n.level ?? "ground")).toEqual(["ground", one.level.id]);
    expect(lift.select).toEqual({ kind: "segment", network: "aisles", id: "lift_1" });
    // The result is a valid layout, as the server will read it.
    expect(() => Layout.parse({ ...emptyLayout(), ...lift.space })).not.toThrow();
  });

  it("leaves a Move To object's path to that object: markup neither draws nor picks it", () => {
    const belt = {
      id: "belt",
      transportLink: "belt",
      points: [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
      ],
    };
    const space = { ...empty(), networks: withBoundPaths([], [belt as never]) };
    expect(space.networks[0]?.segments).toHaveLength(1);
    expect(segmentsOn(space, null)).toEqual([]);
    expect(hitSpace(space, null, [4, 0], 0.1)).toBeNull();
  });

  it("removes a segment with the nodes nothing else uses, and names it by its ref", () => {
    const a = ok(
      addAisle(
        empty(),
        null,
        [
          [0, 0],
          [10, 0],
        ],
        true,
      ),
    );
    const ref = a.select;
    if (!ref) throw new Error("no selection");
    expect(parseSpaceRef(spaceRefId(ref))).toEqual(ref);
    const after = removeSpace(a.space, [ref]);
    expect(after.networks[0]).toMatchObject({ segments: [], nodes: [] });
  });
});

describe("space drawing gestures", () => {
  it("draws an area from a drag and picks it with a click inside", () => {
    const d = drawing(empty());
    const start = press("noGo", { kind: "none" }, [0, 0], d);
    const step = release("noGo", { kind: "drag", from: [0, 0], to: [4, 3] }, d);
    expect(start.draft.kind).toBe("drag");
    const space = step.edit?.ok ? step.edit.space : null;
    expect(space?.areas[0]).toMatchObject({ id: "no_go_1", rule: { kind: "noGo" } });
    expect(space && hitSpace(space, null, [2, 2], 0.1)).toEqual({ kind: "area", id: "no_go_1" });
    expect(space && hitSpace(space, "upper" as LevelId, [2, 2], 0.1)).toBeNull();
  });

  it("measures two points for the floor plan's scale instead of drawing", () => {
    const d = drawing(empty());
    const first = press("scale", { kind: "none" }, [1, 1], d);
    const second = press("scale", first.draft, [7, 9], d);
    expect(second).toEqual({ draft: { kind: "none" }, measured: { from: [1, 1], to: [7, 9] } });
    expect(finish("wall", { kind: "polyline", points: [[0, 0]], cursor: null }, d).edit).toBe(
      undefined,
    );
  });
});

describe("the level Layout shows", () => {
  it("keeps only the paths whose two ends stand on it, so no path is drawn without ends", () => {
    const doc = sampleDocument();
    expect(doc.layout.paths.length).toBeGreaterThan(0);
    const upper = onLevel(doc, "mezz" as LevelId);
    expect(Object.keys(upper.layout.footprints)).toEqual([]);
    expect(upper.layout.paths).toEqual([]);
    expect(onLevel(doc, null).layout.paths).toEqual(doc.layout.paths);
  });
});
