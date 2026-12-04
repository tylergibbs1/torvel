import { applyEdits, EditOpSchema } from "@torvel/commands";
import { boundPaths, EntityType, Layout, Project, Table } from "@torvel/contracts";
import { FLUID_NETWORK, loadSample, SAMPLE_NAMES } from "@torvel/fixtures";
import { describe, expect, expectTypeOf, it } from "vitest";
import { sampleDocument } from "../../src/data/mock/sample-line.ts";
import type { ServerFiles } from "../../src/data/server/mapping/shared.ts";
import { filesToDocument } from "../../src/data/server/mapping/to-document.ts";
import { diffToOps } from "../../src/data/server/mapping/to-ops.ts";
import { documentToFiles } from "../../src/data/server/mapping/to-project.ts";
import type { SampleName } from "../../src/data/server/protocol.ts";
import type { Block, ModelDocument, ObjectId } from "../../src/data/types.ts";
import { addBlock, connect } from "../../src/state/document-ops.ts";

const empty: ServerFiles = {
  project: Project.parse({
    schemaVersion: 1,
    name: "Production line",
    model: {},
    runSettings: { horizon: { value: 8, unit: "h" } },
  }),
  layout: Layout.parse({ schemaVersion: 1, units: "m" }),
};

function toFiles(doc: ModelDocument, base: ServerFiles): ServerFiles {
  const r = documentToFiles(doc, base);
  if (!r.ok) throw new Error(r.problems.map((p) => p.message).join("\n"));
  return r.files;
}

/** What the server would hold after applying the ops (same code path as model.apply). */
const apply = (base: ServerFiles, next: ServerFiles) =>
  applyEdits(
    base,
    diffToOps(base, next).map((op) => EditOpSchema.parse(op)),
  );

describe("editor document ⇄ project files", () => {
  it("UI sample → project → UI sample is lossless", () => {
    const doc = sampleDocument();
    expect(filesToDocument(toFiles(doc, empty))).toEqual(doc);
  });

  it("a Move To that follows a floor path saves path travel and the drawn path", () => {
    const doc = sampleDocument();
    const move: Block = {
      id: "move_belt" as ObjectId,
      kind: "transportLink",
      name: "Belt",
      assumptions: {},
      speed: 2,
      capacity: { kind: "unbounded" },
      path: "path_conveyor",
    };
    const withMove: ModelDocument = {
      ...doc,
      blocks: { ...doc.blocks, [move.id]: move },
      order: [...doc.order, move.id],
      connections: doc.connections.flatMap((c) =>
        c.id === "c_cut_buf"
          ? [
              { ...c, to: move.id },
              { id: "c_belt_buf", from: move.id, fromPort: "out" as const, to: c.to },
            ]
          : [c],
      ),
    };
    const files = toFiles(withMove, empty);
    expect(files.project.model.objects.find((o) => o.id === "move_belt")).toMatchObject({
      travel: { kind: "path", path: "path_conveyor", speed: { value: 2, unit: "m/s" } },
    });
    expect(boundPaths(files.layout)).toContainEqual(
      expect.objectContaining({ id: "path_conveyor", transportLink: move.id }),
    );
    expect(filesToDocument(files).blocks[move.id]).toMatchObject({ path: "path_conveyor" });
  });

  it("the UI sample builds a real model: the embedded queue and router become model objects", () => {
    const { project } = toFiles(sampleDocument(), empty);
    const ids = project.model.objects.map((o) => o.id);
    expect(ids).toContain("proc_cutting_queue");
    expect(ids).not.toContain("proc_assembly_queue");
    const router = project.model.objects.find((o) => o.id === "route_inspect");
    expect(router).toMatchObject({
      rule: {
        kind: "probability",
        branches: [
          { to: "sink_exit", weight: 0.88 },
          { to: "proc_assembly", weight: 0.12 },
        ],
      },
    });
    expect(project.model.connections).toContainEqual({
      id: "c_src_cut",
      from: "src_arrivals",
      to: "proc_cutting_queue",
    });
    expect(project.model.entityTypes.map((t) => t.id)).toEqual(["part"]);
  });

  it("the ops that build the UI sample from an empty project apply on the server", () => {
    const files = toFiles(sampleDocument(), empty);
    expect(apply(empty, files)).toEqual(files);
  });

  it("the workspace offers every bundled sample", () => {
    const names: readonly SampleName[] = SAMPLE_NAMES;
    expectTypeOf<SampleName>().toEqualTypeOf<(typeof SAMPLE_NAMES)[number]>();
    expect(names).toHaveLength(5);
  });

  for (const name of SAMPLE_NAMES) {
    it(`${name}: project → UI → project keeps the model exactly`, () => {
      const base = loadSample(name);
      const back = toFiles(filesToDocument(base), base);
      expect(back.project).toEqual(base.project);
      expect(back.layout.objects).toEqual(base.layout.objects);
      expect(back.layout.networks).toEqual(base.layout.networks);
      expect(back.layout.movement).toEqual(base.layout.movement);
      // Only the editor's presentation is new.
      expect(diffToOps(base, back).map((o) => o.op)).toEqual(["set_editor_layout"]);
    });
  }

  it("a network with every fluid kind: project → UI → project keeps the model exactly", () => {
    const base: ServerFiles = { ...empty, project: Project.parse(FLUID_NETWORK) };
    const back = toFiles(filesToDocument(base), base);
    expect(back.project.model).toEqual(base.project.model);
  });

  it("a drawn wall is one set_pedestrian_space op; erasing the last of it removes the space", () => {
    const base = loadSample("shift-change");
    const doc = filesToDocument(base);
    const space = doc.movement.pedestrians;
    if (!space) throw new Error("sample changed");
    const wall: [number, number][] = [
      [20, 2],
      [20, 6],
    ];
    const drawn: ModelDocument = {
      ...doc,
      movement: { ...doc.movement, pedestrians: { ...space, walls: [...space.walls, wall] } },
    };
    const ops = diffToOps(base, toFiles(drawn, base)).filter((o) => o.op !== "set_editor_layout");
    expect(ops).toEqual([
      { op: "set_pedestrian_space", space: { ...space, walls: [...space.walls, wall] } },
    ]);
    const erased = toFiles({ ...doc, movement: {} }, base);
    expect(erased.layout.movement).toBeUndefined();
    expect(diffToOps(base, erased).filter((o) => o.op !== "set_editor_layout")).toEqual([
      { op: "set_pedestrian_space", space: null },
    ]);
  });

  it("an edit changes only the edited field; unchanged distributions stay as modelled", () => {
    const base = loadSample("production-line");
    const doc = filesToDocument(base);
    const cutting = doc.blocks.proc_cutting;
    if (cutting?.kind !== "processor") throw new Error("sample changed");
    const edited: ModelDocument = {
      ...doc,
      blocks: {
        ...doc.blocks,
        proc_cutting: { ...cutting, duration: { kind: "constant", value: 2, unit: "min" } },
      },
    };
    const ops = diffToOps(base, toFiles(edited, base)).filter((o) => o.op !== "set_editor_layout");
    expect(ops).toEqual([
      {
        op: "update_object",
        id: "proc_cutting",
        changes: { processTime: { kind: "constant", value: 2, unit: "min" } },
      },
    ]);
  });

  it.each([
    { kind: "lognormal", mean: 3, sd: 1.5, unit: "min" },
    { kind: "erlang", k: 4, mean: 3, unit: "min" },
  ] as const)("a $kind process time survives editor → project → editor", (duration) => {
    const base = loadSample("production-line");
    const doc = filesToDocument(base);
    const cutting = doc.blocks.proc_cutting;
    if (cutting?.kind !== "processor") throw new Error("sample changed");
    const files = toFiles(
      { ...doc, blocks: { ...doc.blocks, proc_cutting: { ...cutting, duration } } },
      base,
    );
    const cut = Project.parse(files.project).model.objects.find((o) => o.id === "proc_cutting");
    expect(cut?.kind === "processor" && cut.processTime).toEqual(duration);
    const back = filesToDocument(files).blocks.proc_cutting;
    expect(back?.kind === "processor" && back.duration).toEqual(duration);
  });

  it("removing downtime sends null so the server removes the field", () => {
    const base = loadSample("production-line");
    const doc = filesToDocument(base);
    const cutting = doc.blocks.proc_cutting;
    if (cutting?.kind !== "processor") throw new Error("sample changed");
    const next = toFiles(
      { ...doc, blocks: { ...doc.blocks, proc_cutting: { ...cutting, downtime: null } } },
      base,
    );
    const cut = apply(base, next).project.model.objects.find((o) => o.id === "proc_cutting");
    expect(cut && "downtime" in cut).toBe(false);
  });

  it("a schedule made in the editor reaches the server and the Service on it", () => {
    const base = loadSample("production-line");
    const doc = filesToDocument(base);
    const cutting = doc.blocks.proc_cutting;
    if (cutting?.kind !== "processor") throw new Error("sample changed");
    const h = (value: number) => ({ value, unit: "h" as const });
    const day = {
      id: "day",
      name: "Day",
      cycle: h(24),
      shifts: [{ start: h(6), end: h(14), capacity: null }],
      breaks: [{ start: h(10), end: h(10.5) }],
      exceptions: [{ start: h(48), end: h(72) }],
    };
    const edited: ModelDocument = {
      ...doc,
      schedules: [...doc.schedules, day],
      blocks: { ...doc.blocks, proc_cutting: { ...cutting, schedule: "day" } },
    };
    const next = toFiles(edited, base);
    const ops = diffToOps(base, next).filter((o) => o.op !== "set_editor_layout");
    expect(ops.map((o) => o.op)).toEqual(["set_schedule", "update_object"]);
    const served = apply(base, next);
    expect(served.project.model.schedules).toContainEqual({
      ...day,
      shifts: [{ start: h(6), end: h(14) }],
    });
    expect(filesToDocument(served).schedules).toContainEqual(day);

    const servedDoc = filesToDocument(served);
    const removed = toFiles({ ...servedDoc, schedules: doc.schedules }, served);
    expect(diffToOps(served, removed)).toContainEqual({ op: "remove_schedule", id: "day" });
  });

  it("a table edited in the editor reaches the server, and removing it removes it", () => {
    const base = loadSample("production-line");
    expect(base.project.model.tables).toBeUndefined();
    const doc = filesToDocument(base);
    expect(doc.tables).toEqual([]);
    // No tables in, no tables field out: the model hash of an untouched project is unchanged.
    expect(toFiles(doc, base).project.model.tables).toBeUndefined();
    const rates = Table.parse({
      id: "rates",
      name: "Rates",
      columns: [
        { name: "from", type: "duration", unit: "h" },
        { name: "rate", type: "number" },
      ],
      rows: [
        [0, 60],
        [0.5, 240],
      ],
    });
    const next = toFiles({ ...doc, tables: [rates] }, base);
    const ops = diffToOps(base, next).filter((o) => o.op !== "set_editor_layout");
    expect(ops).toEqual([{ op: "set_table", table: rates }]);
    const served = apply(base, next);
    expect(served.project.model.tables).toEqual([rates]);
    expect(filesToDocument(served).tables).toEqual([rates]);
    const removed = toFiles({ ...filesToDocument(served), tables: [] }, served);
    expect(diffToOps(served, removed)).toContainEqual({ op: "remove_table", id: "rates" });
  });

  it("changeovers round-trip, keeping each modelled time whose mean is unchanged", () => {
    const base = loadSample("production-line");
    const doc = filesToDocument(base);
    const cutting = doc.blocks.proc_cutting;
    if (cutting?.kind !== "processor") throw new Error("sample changed");
    const type = doc.entityTypes[0]?.id ?? "";
    const min = (value: number) => ({ value, unit: "min" as const });
    const withSetup = toFiles(
      {
        ...doc,
        blocks: {
          ...doc.blocks,
          proc_cutting: {
            ...cutting,
            setup: { changeovers: [{ from: type, to: type, time: min(5) }], otherwise: min(2) },
          },
        },
      },
      base,
    );
    const cut = apply(base, withSetup).project.model.objects.find((o) => o.id === "proc_cutting");
    expect(cut?.kind === "processor" && cut.setup).toEqual({
      changeovers: [{ from: type, to: type, time: { kind: "constant", value: 5, unit: "min" } }],
      otherwise: { kind: "constant", value: 2, unit: "min" },
    });
    const back = filesToDocument(withSetup).blocks.proc_cutting;
    expect(back?.kind === "processor" && back.setup?.otherwise).toEqual(min(2));
  });

  it("Gate, Match, Assemble and Unbatch round-trip, and refuse to save while unset", () => {
    const base = loadSample("production-line");
    let doc = filesToDocument(base);
    const type = doc.entityTypes[0]?.id ?? "";
    const blocks: Block[] = [];
    for (const kind of ["gate", "match", "assemble", "unbatch"] as const) {
      const added = addBlock(doc, kind, { x: 0, y: 0 });
      doc = added.doc;
      const fresh = doc.blocks[added.id];
      if (fresh) blocks.push(fresh);
    }
    const [gate, match, assemble, unbatch] = blocks;
    if (gate?.kind !== "gate" || match?.kind !== "match" || assemble?.kind !== "assemble")
      throw new Error("blocks not added");
    const unset = documentToFiles(doc, base);
    expect(unset.ok === false && unset.problems.map((p) => p.object).sort()).toEqual(
      [assemble.id, match.id].sort(),
    );

    const set: Block[] = [
      { ...gate, control: { mode: "takt", interval: { value: 90, unit: "s" }, count: 2 } },
      { ...match, types: [type, "lid"], key: null, capacity: { kind: "finite", value: 3 } },
      { ...assemble, parts: [{ entityType: type, quantity: 2 }], output: "lid" },
    ];
    if (unbatch) set.push(unbatch);
    const lid = { id: "lid", name: "Lid", attributes: [], numbers: [] };
    const files = toFiles(
      {
        ...doc,
        blocks: { ...doc.blocks, ...Object.fromEntries(set.map((b) => [b.id, b])) },
      },
      {
        ...base,
        project: {
          ...base.project,
          model: {
            ...base.project.model,
            entityTypes: [
              ...base.project.model.entityTypes,
              EntityType.parse({ id: "lid", name: "Lid" }),
            ],
          },
        },
      },
    );
    const back = filesToDocument(files);
    for (const b of set) expect(back.blocks[b.id]).toEqual(b);
    expect(back.entityTypes).toContainEqual(lid);
  });

  it("a queue timeout diverts through its timeout port, and needs it connected to save", () => {
    const base = loadSample("production-line");
    let doc = filesToDocument(base);
    const q = addBlock(doc, "queue", { x: 0, y: 0 });
    const lost = addBlock(q.doc, "sink", { x: 0, y: 0 });
    doc = lost.doc;
    const proc = doc.order.find((id) => doc.blocks[id]?.kind === "processor") ?? "";
    const main = connect(doc, q.id, "out", proc);
    if (!main.ok) throw new Error("not connected");
    const queue = main.doc.blocks[q.id];
    if (queue?.kind !== "queue") throw new Error("queue not added");
    const timeout = {
      after: { kind: "constant", value: 5, unit: "min" },
      action: "divert",
    } as const;
    doc = { ...main.doc, blocks: { ...main.doc.blocks, [q.id]: { ...queue, timeout } } };
    const unset = documentToFiles(doc, base);
    expect(unset.ok === false && unset.problems.map((p) => p.object)).toEqual([q.id]);

    const wired = connect(doc, q.id, "outTimeout", lost.id);
    if (!wired.ok) throw new Error("not connected");
    const files = toFiles(wired.doc, base);
    const saved = files.project.model.objects.find((o) => o.id === (q.id as string));
    expect(saved?.kind === "queue" && saved.timeout).toMatchObject({ kind: "divert", to: lost.id });
    const back = filesToDocument(files);
    expect(back.blocks[q.id]).toEqual({ ...queue, timeout });
    expect(back.connections.find((c) => c.from === q.id && c.to === lost.id)?.fromPort).toBe(
      "outTimeout",
    );
  });

  it("a pool's walking round-trips, keeps its speed unit while unchanged, and switches off", () => {
    const base = loadSample("production-line");
    const doc = filesToDocument(base);
    const poolId = doc.order.find((id) => doc.blocks[id]?.kind === "resourcePool") ?? "";
    const pool = doc.blocks[poolId];
    if (pool?.kind !== "resourcePool") throw new Error("no pool");
    const walking = { ...pool, movement: { home: pool.id, speed: 1.5, return: "stay" as const } };
    const files = toFiles({ ...doc, blocks: { ...doc.blocks, [poolId]: walking } }, base);
    const saved = files.project.model.objects.find((o) => o.id === (poolId as string));
    expect(saved?.kind === "resourcePool" && saved.movement).toEqual({
      home: poolId,
      speed: { value: 1.5, unit: "m/s" },
      return: "stay",
    });
    const back = filesToDocument(files);
    expect(back.blocks[poolId]).toEqual(walking);

    const minutes: ServerFiles = {
      ...files,
      project: {
        ...files.project,
        model: {
          ...files.project.model,
          objects: files.project.model.objects.map((o) =>
            o.kind === "resourcePool" && o.movement
              ? { ...o, movement: { ...o.movement, speed: { value: 90, unit: "m/min" } } }
              : o,
          ),
        },
      },
    };
    const kept = toFiles(filesToDocument(minutes), minutes);
    const keptPool = kept.project.model.objects.find((o) => o.id === (poolId as string));
    expect(keptPool?.kind === "resourcePool" && keptPool.movement?.speed).toEqual({
      value: 90,
      unit: "m/min",
    });
    const homeAtProc = filesToDocument(minutes);
    const moved = homeAtProc.blocks[poolId];
    if (moved?.kind !== "resourcePool" || moved.movement === null) throw new Error("not walking");
    const off = toFiles(
      { ...homeAtProc, blocks: { ...homeAtProc.blocks, [poolId]: { ...moved, movement: null } } },
      minutes,
    );
    const offPool = off.project.model.objects.find((o) => o.id === (poolId as string));
    expect(offPool?.kind === "resourcePool" && offPool.movement).toBeUndefined();
  });

  it("Assign, Measure end and a condition router round-trip, and refuse to save while unset", () => {
    const sample = loadSample("production-line");
    const model = sample.project.model;
    const base: ServerFiles = {
      ...sample,
      project: {
        ...sample.project,
        model: {
          ...model,
          entityTypes: model.entityTypes.map((x) =>
            EntityType.parse({ ...x, attributes: { size: { type: "number", default: 1 } } }),
          ),
        },
      },
    };
    let doc = filesToDocument(base);
    const ids: string[] = [];
    for (const kind of ["assign", "measureStart", "measureEnd", "router"] as const) {
      const added = addBlock(doc, kind, { x: 0, y: 0 });
      doc = added.doc;
      ids.push(added.id);
    }
    const [assignId = "", startId = "", endId = "", routerId = ""] = ids;
    const proc = doc.order.find((id) => doc.blocks[id]?.kind === "processor") ?? "";
    const sink = doc.order.find((id) => doc.blocks[id]?.kind === "sink") ?? "";
    for (const [from, port, to] of [
      [assignId, "out", startId],
      [startId, "out", endId],
      [endId, "out", routerId],
      [routerId, "outT", proc],
      [routerId, "outF", sink],
    ] as const) {
      const r = connect(doc, from, port, to);
      if (!r.ok) throw new Error("not connected");
      doc = r.doc;
    }
    const block = <K extends Block["kind"]>(id: string, kind: K) => {
      const b = doc.blocks[id];
      if (b?.kind !== kind) throw new Error(`${id} is not a ${kind}`);
      return b as Extract<Block, { kind: K }>;
    };
    const router = block(routerId, "router");
    doc = {
      ...doc,
      blocks: {
        ...doc.blocks,
        [routerId]: { ...router, condition: "" },
      },
    };
    const unset = documentToFiles(doc, base);
    expect(unset.ok === false && unset.problems.map((p) => p.object).sort()).toEqual(
      [endId, routerId].sort(),
    );

    const attribute = "size";
    const set: Block[] = [
      {
        ...block(assignId, "assign"),
        assign: [{ attribute, value: { kind: "fixed", value: 3 } }],
      },
      { ...block(endId, "measureEnd"), starts: [startId as ObjectId] },
      { ...router, condition: `${attribute} >= 2 and size < 9` },
    ];
    const files = toFiles(
      { ...doc, blocks: { ...doc.blocks, ...Object.fromEntries(set.map((b) => [b.id, b])) } },
      base,
    );
    const saved = files.project.model.objects.find((o) => o.id === (routerId as string));
    expect(saved?.kind === "router" && saved.rule).toMatchObject({
      kind: "condition",
      cases: [{ when: `${attribute} >= 2 and size < 9`, to: proc }],
      default: sink,
    });
    const back = filesToDocument(files);
    for (const b of set) expect(back.blocks[b.id]).toEqual(b);
  });

  it("reports what the model cannot hold instead of saving it", () => {
    const doc = sampleDocument();
    const result = documentToFiles(
      { ...doc, connections: doc.connections.filter((c) => c.from !== "route_inspect") },
      empty,
    );
    expect(result).toMatchObject({
      ok: false,
      problems: [expect.objectContaining({ object: "route_inspect" })],
    });
  });

  it("assumption statuses round-trip and keep the modelled statements", () => {
    const base = loadSample("production-line");
    const doc = filesToDocument(base);
    expect(doc.blocks.proc_cutting?.assumptions).toEqual({
      duration: { status: "measured", source: "Time study 2026-Q3" },
      downtime: { status: "imported", source: "CMMS export" },
    });
    const cutting = doc.blocks.proc_cutting;
    if (!cutting) throw new Error("sample changed");
    const next = toFiles(
      {
        ...doc,
        blocks: {
          ...doc.blocks,
          proc_cutting: {
            ...cutting,
            assumptions: { ...cutting.assumptions, servers: { status: "estimated" } },
          },
        },
      },
      base,
    );
    const about = apply(base, next).project.model.assumptions.filter(
      (a) => a.subject?.objectId === "proc_cutting",
    );
    expect(about.map((a) => [a.id, a.subject?.field, a.status])).toEqual([
      ["a_cutting_time", "processTime", "measured"],
      ["a_cutting_downtime", "downtime", "imported"],
      ["a_proc_cutting_capacity", "capacity", "estimated"],
    ]);
    expect(about[0]?.source).toBe("Time study 2026-Q3");
  });

  it("writes an edited source note and drops a cleared one", () => {
    const base = loadSample("production-line");
    const doc = filesToDocument(base);
    const cutting = doc.blocks.proc_cutting;
    if (!cutting) throw new Error("sample changed");
    const next = toFiles(
      {
        ...doc,
        blocks: {
          ...doc.blocks,
          proc_cutting: {
            ...cutting,
            assumptions: {
              duration: { status: "measured", source: "Stopwatch, line 2" },
              downtime: { status: "imported" },
            },
          },
        },
      },
      base,
    );
    const about = apply(base, next).project.model.assumptions.filter(
      (a) => a.subject?.objectId === "proc_cutting",
    );
    expect(about.map((a) => [a.subject?.field, a.source])).toEqual([
      ["processTime", "Stopwatch, line 2"],
      ["downtime", undefined],
    ]);
  });
});
