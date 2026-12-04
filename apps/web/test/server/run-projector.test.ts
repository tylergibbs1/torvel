import type { SimSnapshot } from "@torvel/contracts";
import { loadSample } from "@torvel/fixtures";
import { describe, expect, it } from "vitest";
import { entityFloorPosition } from "../../src/data/geometry.ts";
import { sampleDocument } from "../../src/data/mock/sample-line.ts";
import { filesToDocument } from "../../src/data/server/mapping/to-document.ts";
import { RunProjector } from "../../src/data/server/run-projector.ts";

const doc = sampleDocument();
const id = doc.order[0] as string;

const snapshot = (timeMs: number, state: "busy" | "offShift"): SimSnapshot =>
  ({
    timeMs,
    horizonMs: 3_600_000,
    warmupMs: 0,
    eventCount: timeMs,
    finished: false,
    objects: { [id]: { state, occupancy: 0, capacity: 1 } },
    entities: [],
  }) as unknown as SimSnapshot;

describe("RunProjector", () => {
  it("shows a station off shift as off shift, not idle, and times it separately", () => {
    const p = new RunProjector(doc, new Map());
    p.accept(snapshot(0, "busy"), 0);
    p.accept(snapshot(1000, "offShift"), 0);
    p.accept(snapshot(4000, "offShift"), 0);
    const block = p.frame({ status: "running" }, 1).blocks[id];
    expect(block?.state).toBe("offShift");
    expect(block?.stateTime.offShift).toBeCloseTo(0.75);
    expect(block?.stateTime.idle).toBe(0);
  });

  it("draws a part on a Move To travelling along its floor path, not parked beside it", () => {
    const line = filesToDocument(loadSample("production-line"));
    const p = new RunProjector(line, new Map());
    p.accept(
      {
        timeMs: 1000,
        horizonMs: 3_600_000,
        warmupMs: 0,
        eventCount: 1,
        finished: false,
        objects: {},
        entities: [
          { id: 0, type: "part", objectId: "conv_to_assembly", activity: "moving", progress: 0.5 },
        ],
      } as unknown as SimSnapshot,
      0,
    );
    const [part] = p.frame({ status: "running" }, 1).entities;
    if (part === undefined) throw new Error("no part");
    const conns = new Map(line.connections.map((c) => [c.id, c]));
    const at = entityFloorPosition(line.layout, conns, part.placement);
    const cutting = line.layout.footprints.proc_cutting;
    const buffer = line.layout.footprints.q_buffer;
    if (cutting === undefined || buffer === undefined) throw new Error("sample changed");
    // Halfway along the drawn route from Cutting to the assembly buffer, on the floor between.
    expect(at.onEdge).toBe(true);
    expect(at.x).toBeCloseTo((cutting.x + buffer.x) / 2);
    expect(at.y).toBeCloseTo(cutting.y);
  });
});
