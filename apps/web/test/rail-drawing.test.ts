/**
 * Drawing rail on Layout: the track gesture, laying track into a yard (joining nodes, adding a
 * switch where three tracks meet, refusing a fourth), picking a track or switch, and where
 * tracks, signals and trains are drawn.
 */
import { Layout, Project } from "@torvel/contracts";
import { describe, expect, it } from "vitest";
import { railYards } from "../src/data/rail.ts";
import type { ServerFiles } from "../src/data/server/mapping/shared.ts";
import { filesToDocument } from "../src/data/server/mapping/to-document.ts";
import { documentToFiles } from "../src/data/server/mapping/to-project.ts";
import type { BlockOfKind, ModelDocument } from "../src/data/types.ts";
import { finish, press } from "../src/workspace/layout/space/draw.ts";
import { drawTrack } from "../src/workspace/rail/draw-track.ts";
import {
  bodyBoxes,
  hitRail,
  parseRailRef,
  pointAlong,
  railRefId,
  signalsOf,
  standingBody,
  trackLines,
} from "../src/workspace/rail/geometry.ts";

const empty: ServerFiles = {
  project: Project.parse({
    schemaVersion: 1,
    name: "Rail",
    model: {},
    runSettings: { horizon: { value: 1, unit: "h" } },
  }),
  layout: Layout.parse({ schemaVersion: 2, units: "m" }),
};

const lay = (doc: ModelDocument, points: [number, number][]) => {
  const r = drawTrack(doc, points, 0.5);
  if (!r.ok) throw new Error(r.problem);
  return r;
};
const yardOf = (doc: ModelDocument) => {
  const y = railYards(doc)[0];
  if (!y) throw new Error("no yard");
  return y;
};

describe("drawing track", () => {
  it("is a polyline gesture: clicked corners, finished into the track to lay", () => {
    const d = { space: filesToDocument(empty).space, level: null, areaName: () => "" };
    let draft = press("track", { kind: "none" }, [0, 0], d).draft;
    draft = press("track", draft, [20, 0], d).draft;
    expect(finish("track", draft, d).track).toEqual([
      [0, 0],
      [20, 0],
    ]);
  });

  it("starts a yard of its own away from any, one track per leg, and saves", () => {
    const r = lay(filesToDocument(empty), [
      [10, 10],
      [30, 10],
      [50, 10],
    ]);
    const yard = yardOf(r.doc);
    expect(yard.nodes.map((n) => [n.id, n.x, n.y])).toEqual([
      ["node1", 10, 10],
      ["node2", 30, 10],
      ["node3", 50, 10],
    ]);
    expect(yard.tracks).toEqual([
      { id: "track1", from: "node1", to: "node2" },
      { id: "track2", from: "node2", to: "node3" },
    ]);
    expect(yard.switches).toEqual([]);
    expect(parseRailRef(r.select)).toEqual({ yard: yard.id, kind: "track", id: "track2" });
    expect(documentToFiles(r.doc, empty).ok).toBe(true);
  });

  it("joins a node it starts on and adds a switch where three tracks meet", () => {
    const line = lay(filesToDocument(empty), [
      [0, 0],
      [20, 0],
      [40, 0],
    ]).doc;
    const r = lay(line, [
      [20.2, 0.1],
      [35, 10],
    ]);
    const yard = yardOf(r.doc);
    expect(railYards(r.doc)).toHaveLength(1);
    expect(yard.tracks.at(-1)).toEqual({ id: "track3", from: "node2", to: "node4" });
    // The toe points away from both branches; the normal route runs straight on from it.
    expect(yard.switches).toEqual([
      {
        node: "node2",
        toe: "track1",
        normal: "track2",
        reverse: "track3",
        throwTime: { value: 5, unit: "s" },
        position: "normal",
      },
    ]);
    expect(documentToFiles(r.doc, empty).ok).toBe(true);
  });

  it("refuses a fourth track at a node, and a line that lays nothing", () => {
    let doc = lay(filesToDocument(empty), [
      [0, 0],
      [20, 0],
      [40, 0],
    ]).doc;
    doc = lay(doc, [
      [20, 0],
      [30, 10],
    ]).doc;
    expect(
      drawTrack(
        doc,
        [
          [20, 0],
          [30, -10],
        ],
        0.5,
      ),
    ).toEqual({
      ok: false,
      problem: "tooManyTracks",
    });
    expect(
      drawTrack(
        doc,
        [
          [0, 0],
          [20, 0],
        ],
        0.5,
      ),
    ).toEqual({ ok: false, problem: "tooShort" });
  });
});

describe("a yard on the floor", () => {
  it("sizes an opened project's floor to run under every track", () => {
    const doc = lay(filesToDocument(empty), [
      [10, 10],
      [150, 60],
    ]).doc;
    const files = documentToFiles(doc, empty);
    if (!files.ok) throw new Error("not saved");
    const { width, depth } = filesToDocument({
      ...files.files,
      layout: { ...files.files.layout, editor: undefined },
    }).layout;
    expect(width).toBeGreaterThanOrEqual(150);
    expect(depth).toBeGreaterThanOrEqual(60);
  });
});

describe("rail geometry", () => {
  const yardWith = (doc: ModelDocument) =>
    yardOf(
      lay(doc, [
        [0, 0],
        [100, 0],
        [100, 50],
      ]).doc,
    );

  it("scales a stated running length onto the drawn line", () => {
    const base = yardWith(filesToDocument(empty));
    const yard = {
      ...base,
      tracks: base.tracks.map((t) =>
        t.id === "track1" ? { ...t, length: { value: 200, unit: "m" as const } } : t,
      ),
    };
    const lines = trackLines(yard);
    expect(pointAlong(lines, ["track1>"], 100)?.at).toEqual([50, 0]);
    expect(pointAlong(lines, ["track1<"], 50)?.at).toEqual([75, 0]);
    // Past the first track it runs on up the second, and stops at the path's end.
    expect(pointAlong(lines, ["track1>", "track2>"], 225)?.at).toEqual([100, 25]);
    expect(pointAlong(lines, ["track1>", "track2>"], 999)?.at).toEqual([100, 50]);
    expect(pointAlong(lines, ["nope>"], 1)).toBeNull();
  });

  it("stands a train on its start track, locomotive at the facing end", () => {
    const doc = lay(filesToDocument(empty), [
      [0, 0],
      [100, 0],
    ]).doc;
    const yard = yardOf(doc);
    const train = {
      kind: "train",
      locomotive: { length: { value: 20, unit: "m" } },
      cars: [{ count: 2, length: { value: 15, unit: "m" }, capacity: 1 }],
      start: { track: "track1", facing: "node1" },
    } as unknown as BlockOfKind<"train">;
    const body = standingBody(yard, train);
    expect(body?.path).toEqual(["track1<"]);
    const boxes = bodyBoxes(trackLines(yard), body ?? { path: [], front: 0, vehicles: [] });
    // Locomotive first, at the n1 end (x = 0), then the cars behind it toward n2.
    expect(boxes.map((b) => [b.loco, Math.round(b.at[0] * 10) / 10])).toEqual([
      [true, 10],
      [false, 27.5],
      [false, 42.5],
    ]);
  });

  it("puts a signal at each end of every track, beside it", () => {
    const yard = yardOf(
      lay(filesToDocument(empty), [
        [0, 0],
        [100, 0],
      ]).doc,
    );
    const s = signalsOf(trackLines(yard));
    expect(s.map((x) => x.track)).toEqual(["track1", "track1"]);
    expect(s.map((x) => x.at)).toEqual([
      [2, 1.6],
      [98, -1.6],
    ]);
  });

  it("picks a switch over the tracks at it, else the nearest track", () => {
    let doc = lay(filesToDocument(empty), [
      [0, 0],
      [20, 0],
      [40, 0],
    ]).doc;
    doc = lay(doc, [
      [20, 0],
      [30, 10],
    ]).doc;
    const yards = railYards(doc);
    const id = yardOf(doc).id;
    expect(hitRail(yards, [20.3, 0.2], 1)).toEqual({ yard: id, kind: "switch", id: "node2" });
    expect(hitRail(yards, [8, 0.4], 1)).toEqual({ yard: id, kind: "track", id: "track1" });
    expect(hitRail(yards, [8, 5], 1)).toBeNull();
    const ref = { yard: id, kind: "track", id: "track2" } as const;
    expect(parseRailRef(railRefId(ref))).toEqual(ref);
  });
});
