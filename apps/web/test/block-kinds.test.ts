import { describe, expect, it } from "vitest";
import { byKind, type KindTable } from "../src/data/block-kinds.ts";
import { BLOCK_KINDS, type Block, objectId } from "../src/data/types.ts";
import { defaultBlock } from "../src/state/document-ops.ts";
import { summary } from "../src/workspace/process/BlockNode.tsx";
import { machineHeight, machineParts } from "../src/workspace/three/machine-parts.ts";

const blocks: readonly Block[] = BLOCK_KINDS.map((k) => defaultBlock(k, objectId(`b_${k}`), k));

describe("block kind tables", () => {
  it("runs the entry for the block's own kind, with the extra arguments", () => {
    const table: KindTable<Block, string, [suffix: string]> = {
      source: (b, s) => `source ${b.arrivals.mode}${s}`,
      tableSource: (b, s) => `table source ${b.arrivals.kind}${s}`,
      sink: (_b, s) => `sink${s}`,
      queue: (b, s) => `queue ${b.discipline}${s}`,
      delay: (_b, s) => `delay${s}`,
      processor: (b, s) => `processor ${b.servers}${s}`,
      resourcePool: (b, s) => `pool ${b.capacity}${s}`,
      router: (_b, s) => `router${s}`,
      batch: (b, s) => `batch ${b.size}${s}`,
      split: (b, s) => `split ${b.copies}${s}`,
      transportLink: (_b, s) => `move${s}`,
      storage: (_b, s) => `storage${s}`,
      conveyor: (b, s) => `conveyor ${b.speed}${s}`,
      transfer: (b, s) => `transfer ${b.device}${s}`,
      seize: (b, s) => `seize ${b.preemption}${s}`,
      release: (b, s) => `release ${b.pools.length}${s}`,
      gate: (b, s) => `gate ${b.control.mode}${s}`,
      match: (b, s) => `match ${b.key ?? "-"}${s}`,
      assemble: (b, s) => `assemble ${b.parts.length}${s}`,
      unbatch: (_b, s) => `unbatch${s}`,
      assign: (b, s) => `assign ${b.assign.length}${s}`,
      measureStart: (_b, s) => `mark${s}`,
      measureEnd: (b, s) => `measure ${b.starts.length}${s}`,
      fleet: (b, s) => `fleet ${b.vehicles}${s}`,
      fleetTransport: (_b, s) => `carry${s}`,
      rack: (b, s) => `rack ${b.structure.aisles}${s}`,
      pickTour: (b, s) => `pick ${b.routing}${s}`,
      crane: (b, s) => `crane ${b.cranes}${s}`,
      jib: (b, s) => `jib ${b.reach.kind}${s}`,
      lift: (b, s) => `lift ${b.cabin}${s}`,
      bulkSupply: (b, s) => `supply ${b.spec.product}${s}`,
      tank: (b, s) => `tank ${b.spec.capacity.value}${s}`,
      pipe: (b, s) => `pipe ${b.spec.priority}${s}`,
      valve: (b, s) => `valve ${b.spec.control.kind}${s}`,
      blender: (b, s) => `blender ${b.spec.recipe.length}${s}`,
      bulkDrain: (_b, s) => `drain${s}`,
      filler: (b, s) => `filler ${b.spec.amount.value}${s}`,
      discharger: (b, s) => `discharger ${b.spec.amount.kind}${s}`,
      railYard: (b, s) => `yard ${b.tracks.length}${s}`,
      train: (b, s) => `train ${b.cars.length}${s}`,
      railTransport: (_b, s) => `rail${s}`,
    };
    expect(blocks.map((b) => byKind(table, b, "!"))).toEqual([
      "source interarrival!",
      "sink!",
      "queue fifo!",
      "delay!",
      "processor 1!",
      "router!",
      "gate takt!",
      "batch 4!",
      "split 2!",
      "match -!",
      "assemble 0!",
      "unbatch!",
      "assign 0!",
      "mark!",
      "measure 0!",
      "pool 1!",
      "seize none!",
      "release 0!",
      "move!",
      "storage!",
      "conveyor 0.5!",
      "transfer rightAngle!",
      "fleet 2!",
      "carry!",
      "rack 2!",
      "pick sShape!",
      "crane 1!",
      "jib trolley!",
      "lift 1!",
      "supply water!",
      "tank 1000!",
      "pipe 0!",
      "valve fixed!",
      "blender 2!",
      "drain!",
      "filler 100!",
      "discharger fixed!",
      "yard 2!",
      "train 1!",
      "rail!",
      "table source rate!",
    ]);
  });

  it("refuses a table that leaves a kind out", () => {
    // @ts-expect-error: no entry for storage, so adding a kind is a compile error at every table.
    const partial: KindTable<Block, number> = {
      source: () => 0,
      tableSource: () => 0,
      sink: () => 0,
      queue: () => 0,
      delay: () => 0,
      processor: () => 0,
      resourcePool: () => 0,
      router: () => 0,
      batch: () => 0,
      split: () => 0,
      transportLink: () => 0,
    };
    expect(Object.keys(partial)).not.toContain("storage");
  });

  it.each(blocks)("$kind: has defaults, a summary, a machine and a height", (block) => {
    expect(defaultBlock(block.kind, block.id, block.name).kind).toBe(block.kind);
    expect(summary(block)).not.toBe("");
    expect(machineParts(block, 3, 3).length).toBeGreaterThan(0);
    expect(machineHeight(block)).toBeGreaterThan(0);
  });
});
