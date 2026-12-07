import { isUnitHolder } from "@torvel/contracts";
import type { SurfaceRole } from "@torvel/ui";
import { byKind, type KindTable } from "../../data/block-kinds.ts";
import type { Block } from "../../data/types.ts";
import type { PackShape } from "./mesh-pack.ts";
import { BEAM, rackFrame, rackOutline } from "./rack-geometry.ts";

/**
 * Each machine kind as a list of primitive parts in footprint-local metres (x across the
 * footprint width, z across its depth, y up). Unit geometries (box 1 m, cylinder and sphere
 * of 1 m diameter) are scaled per part, so every part of every machine of a shape and role
 * can share one instanced mesh. Pack shapes are mesh-pack meshes at their real size (scale 1),
 * drawn only once their mesh has loaded, so every machine must read whole without them.
 */
export type Shape = "box" | "cylinder" | "sphere" | PackShape;

export interface Part {
  readonly shape: Shape;
  readonly role: SurfaceRole;
  readonly pos: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  /** Rotation about x (radians), for tilted panels and lying rollers. */
  readonly rotX?: number;
}

const box = (role: SurfaceRole, pos: Part["pos"], scale: Part["scale"], rotX?: number): Part => ({
  shape: "box",
  role,
  pos,
  scale,
  ...(rotX ? { rotX } : {}),
});
/** A mesh-pack mesh at real size: its body in `role`, its dark trim in "conveyor". */
const packed = (
  name: "tote" | "carton" | "pallet",
  role: SurfaceRole,
  pos: Part["pos"],
): Part[] => [
  { shape: name, role, pos, scale: [1, 1, 1] },
  { shape: `${name}.shade`, role: "conveyor", pos, scale: [1, 1, 1] },
];
const cyl = (role: SurfaceRole, pos: Part["pos"], scale: Part["scale"], rotX?: number): Part => ({
  shape: "cylinder",
  role,
  pos,
  scale,
  ...(rotX ? { rotX } : {}),
});

/** A Move To that follows a floor path is drawn by the path (belt or aisle), not as a machine. */
const onPath = (block: Block) => block.kind === "transportLink" && block.path !== null;

const handover = (w: number, d: number): Part[] => [box("area", [0, 0.01, 0], [w, 0.02, d])];

const generic = (_b: Block, w: number, d: number): Part[] => [
  box("machine", [0, 0.4, 0], [w * 0.8, 0.8, d * 0.8]),
];

const PARTS: KindTable<Block, Part[], [w: number, d: number]> = {
  processor: (_b, w, d) => machiningCell(w, d),
  source: (_b, w, d) => dock(w, d, true),
  tableSource: (_b, w, d) => dock(w, d, true),
  sink: (_b, w, d) => dock(w, d, false),
  queue: (_b, w, d) => rollerTable(w, d),
  storage: (_b, w, d) => rollerTable(w, d),
  router: (_b, w) => [
    cyl("machineShade", [0, 0.04, 0], [w * 0.9, 0.08, w * 0.9]),
    cyl("machine", [0, 0.4, 0], [w * 0.7, 0.72, w * 0.7]),
    box("machineShade", [0, 0.79, 0], [w * 0.75, 0.06, 0.12]),
  ],
  resourcePool: (block, w, d) => {
    const n = Math.min(6, Math.max(1, block.capacity));
    return [
      box("area", [0, 0.01, 0], [w, 0.02, Math.min(d, 1.6)]),
      ...Array.from({ length: n }, (_, i) => operator(-w / 2 + (w / (n + 1)) * (i + 1), 0)).flat(),
    ];
  },
  delay: generic,
  batch: generic,
  split: generic,
  // A marked spot on the floor where units are handed over: nothing stands there.
  seize: (_b, w, d) => handover(w, d),
  release: (_b, w, d) => handover(w, d),
  // Two posts and a bar across the way.
  gate: (_b, w) => [
    box("machine", [-w * 0.45, 0.5, 0], [0.1, 1, 0.1]),
    box("machine", [w * 0.45, 0.5, 0], [0.1, 1, 0.1]),
    box("machineShade", [0, 0.9, 0], [w * 0.9, 0.08, 0.08]),
  ],
  match: generic,
  assemble: generic,
  unbatch: generic,
  // Bookkeeping stops: a marked spot on the floor, nothing stands there.
  assign: (_b, w, d) => handover(w, d),
  measureStart: (_b, w, d) => handover(w, d),
  measureEnd: (_b, w, d) => handover(w, d),
  transportLink: generic,
  // A belt is drawn by its layout belt; without one, a short belt on legs.
  conveyor: (_b, w, d) => rollerTable(w, d),
  transfer: (block, w) => [
    box("machineShade", [0, 0.35, 0], [w * 0.8, 0.7, w * 0.8]),
    block.device === "turntable"
      ? cyl("machine", [0, 0.78, 0], [w * 0.9, 0.12, w * 0.9])
      : box("machine", [0, 0.78, 0], [w * 0.9, 0.12, w * 0.9]),
  ],
  // Parking bays with the fleet's vehicles standing in them (up to six drawn).
  fleet: (block, w, d) => {
    const n = Math.min(6, Math.max(1, block.vehicles));
    return [
      box("area", [0, 0.01, 0], [w, 0.02, d]),
      ...Array.from({ length: n }, (_, i) => vehicle(-w / 2 + (w / (n + 1)) * (i + 1), 0)).flat(),
    ];
  },
  // Where a vehicle loads: a marked spot, nothing stands there.
  fleetTransport: (_b, w, d) => handover(w, d),
  rack: (block) => rackParts(block),
  // Where orders start their tour: a marked spot, the picker walks the rack's aisles.
  pickTour: (_b, w, d) => handover(w, d),
  // Overhead: a column at each corner and a rail along each side. Gantry: rails on the floor,
  // and the bridge brings its own legs. The bridge moves (Devices).
  crane: (block, w, d) =>
    block.support === "gantry"
      ? [
          box("machineShade", [0, 0.05, -d / 2], [w, 0.1, 0.2]),
          box("machineShade", [0, 0.05, d / 2], [w, 0.1, 0.2]),
        ]
      : [
          ...corners(w / 2, d / 2).map(([x, z]) =>
            box("machineShade", [x, CRANE_RAIL / 2, z], [0.3, CRANE_RAIL, 0.3]),
          ),
          box("machine", [0, CRANE_RAIL, -d / 2], [w, 0.3, 0.3]),
          box("machine", [0, CRANE_RAIL, d / 2], [w, 0.3, 0.3]),
        ],
  // The mast on its base plate; the arm slews and the hook moves (Devices).
  jib: () => [
    box("machineShade", [0, 0.1, 0], [1.2, 0.2, 1.2]),
    cyl("machine", [0, JIB_MAST / 2, 0], [0.4, JIB_MAST, 0.4]),
  ],
  // The shaft: four posts; the cabin moves (Devices).
  lift: (_b, w, d) =>
    corners(w / 2.2, d / 2.2).map(([x, z]) =>
      box("machineShade", [x, LIFT_SHAFT / 2, z], [0.12, LIFT_SHAFT, 0.12]),
    ),
  // A hopper on a stand.
  bulkSupply: (_b, w, d) => [
    cyl("machineShade", [0, 0.45, 0], [Math.min(w, d) * 0.3, 0.9, Math.min(w, d) * 0.3]),
    box("machine", [0, 1.3, 0], [w * 0.8, 0.8, d * 0.8]),
  ],
  // A vessel frame: base, rim and four posts; FluidLevels draws the liquid inside it.
  tank: (_b, w, d) => {
    const r = Math.min(w, d) * 0.45;
    const post = (x: number, z: number) => box("machine", [x, TANK_H / 2, z], [0.08, TANK_H, 0.08]);
    return [
      cyl("machineShade", [0, 0.05, 0], [2 * r, 0.1, 2 * r]),
      cyl("machineShade", [0, TANK_H, 0], [2 * r, 0.06, 2 * r]),
      post(r * 0.7, r * 0.7),
      post(-r * 0.7, r * 0.7),
      post(r * 0.7, -r * 0.7),
      post(-r * 0.7, -r * 0.7),
    ];
  },
  // A run of pipe on two supports; FluidLevels marks it while fluid flows.
  pipe: (_b, w, d) => [
    box("machineShade", [-w * 0.35, PIPE_Y / 2, 0], [0.1, PIPE_Y, Math.min(d, 0.4)]),
    box("machineShade", [w * 0.35, PIPE_Y / 2, 0], [0.1, PIPE_Y, Math.min(d, 0.4)]),
    box("machine", [0, PIPE_Y, 0], [w, 0.2, 0.2]),
  ],
  // A valve body with its handwheel.
  valve: (_b, w) => [
    box("machine", [0, PIPE_Y, 0], [w * 0.6, 0.35, 0.35]),
    cyl("machineShade", [0, PIPE_Y + 0.25, 0], [0.06, 0.3, 0.06]),
    cyl("machineShade", [0, PIPE_Y + 0.42, 0], [w * 0.5, 0.05, w * 0.5]),
  ],
  // A mixing vessel with its drive on top.
  blender: (_b, w, d) => [
    cyl("machine", [0, 0.75, 0], [Math.min(w, d) * 0.7, 1.5, Math.min(w, d) * 0.7]),
    box("machineShade", [0, 1.65, 0], [0.5, 0.3, 0.5]),
  ],
  // A floor funnel.
  bulkDrain: (_b, w, d) => [
    cyl("machineShade", [0, 0.3, 0], [Math.min(w, d) * 0.7, 0.6, Math.min(w, d) * 0.7]),
  ],
  // A spout over the spot where the entity is filled.
  filler: (_b, w, d) => [
    box("area", [0, 0.01, 0], [w, 0.02, d]),
    box("machineShade", [-w * 0.4, 1.1, 0], [0.12, 2.2, 0.12]),
    box("machine", [-w * 0.1, 2.1, 0], [w * 0.7, 0.25, 0.3]),
    cyl("machine", [0.15, 1.8, 0], [0.2, 0.4, 0.2]),
  ],
  // A grate the entity empties into.
  discharger: (_b, w, d) => [
    box("area", [0, 0.01, 0], [w, 0.02, d]),
    box("machineShade", [0, 0.06, 0], [w * 0.6, 0.12, d * 0.6]),
  ],
  // A yard's tracks and a train's cars are drawn on the floor where they run (rail layer); the
  // yard's own spot holds the signal cabin that sets its routes.
  railYard: (_b, w, d) => [
    box("machine", [0, 1.2, 0], [Math.min(w, 3), 2.4, Math.min(d, 2)]),
    box("machineShade", [0, 2.5, 0], [Math.min(w, 3) + 0.3, 0.2, Math.min(d, 2) + 0.3]),
  ],
  // The train runs on its tracks; its own spot holds a timetable board on a post.
  train: () => [
    cyl("machineShade", [0, 0.9, 0], [0.08, 1.8, 0.08]),
    box("machine", [0, 1.7, 0], [0.9, 0.6, 0.06]),
  ],
  railTransport: (_b, w, d) => handover(w, d),
};

/** Height of a crane's rails and a lift's shaft, metres. */
export const CRANE_RAIL = 6;
/** Height of a jib's mast, where its arm turns, metres. */
export const JIB_MAST = 5;
const LIFT_SHAFT = 6;

const corners = (x: number, z: number): [number, number][] => [
  [-x, -z],
  [x, -z],
  [-x, z],
  [x, z],
];

/** Shelving: uprights and shelf beams on both faces of every aisle; floor lanes are marked out. */
function rackParts(block: Extract<Block, { kind: "rack" }>): Part[] {
  const f = rackFrame(block.structure);
  if (block.structure.kind === "floor")
    return [box("area", [0, 0.01, 0], [f.length, 0.02, f.depth])];
  const { posts, beams } = rackOutline(block.structure, f);
  return [
    ...posts.map((p) => box("machineShade", [p.x, f.height / 2, p.z], [0.08, f.height, p.d])),
    ...beams.map((b) => box("machine", [0, b.y - BEAM / 2, b.z], [f.length, BEAM, b.d])),
  ];
}

/** Height of a tank's frame and of a pipe's run above the floor, metres. */
export const TANK_H = 2.4;
export const PIPE_Y = 0.6;

export function machineParts(block: Block, w: number, d: number): Part[] {
  if (onPath(block)) return [];
  return byKind(PARTS, block, w, d);
}

/**
 * A machining cell, flow along +x: an enclosure on a plinth with a recessed viewing window,
 * a roof hood, an operator pendant, a coolant tank behind, and a loading table on the infeed
 * side whose top (0.95 m) is where parts in process sit.
 */
function machiningCell(w: number, d: number): Part[] {
  const bodyW = w * 0.58;
  const bodyX = w * 0.17;
  const bodyD = d * 0.72;
  const front = bodyD / 2;
  const tableX = -w * 0.3;
  const tableW = w * 0.34;
  const tableD = d * 0.62;
  const legs = [-1, 1].flatMap((sx) =>
    [-1, 1].map((sz) =>
      box(
        "machineShade",
        [tableX + (sx * tableW) / 2.3, 0.45, (sz * tableD) / 2.3],
        [0.07, 0.9, 0.07],
      ),
    ),
  );
  return [
    box("machineShade", [bodyX, 0.06, 0], [bodyW + 0.2, 0.12, bodyD + 0.2]),
    box("machine", [bodyX, 0.95, 0], [bodyW, 1.66, bodyD]),
    box("machineShade", [bodyX, 1.82, 0], [bodyW + 0.08, 0.08, bodyD + 0.08]),
    // Viewing window, recessed in a frame on the front face.
    box("machineShade", [bodyX - bodyW * 0.08, 1.15, front + 0.005], [bodyW * 0.56, 0.72, 0.02]),
    box("conveyor", [bodyX - bodyW * 0.08, 1.15, front + 0.012], [bodyW * 0.48, 0.62, 0.02]),
    // Door handle and the chip drawer under the window.
    box("machineShade", [bodyX + bodyW * 0.24, 1.1, front + 0.03], [0.04, 0.4, 0.04]),
    box("machineShade", [bodyX - bodyW * 0.08, 0.42, front + 0.01], [bodyW * 0.6, 0.22, 0.03]),
    // Operator pendant on a swing arm, tilted toward the aisle.
    box("machineShade", [bodyX + bodyW / 2 + 0.05, 1.5, front - 0.1], [0.06, 0.06, 0.4]),
    box("machine", [bodyX + bodyW / 2 + 0.12, 1.3, front + 0.12], [0.1, 0.46, 0.34], -0.35),
    // Coolant tank behind.
    cyl("machineShade", [bodyX + bodyW * 0.25, 0.35, -front - 0.18], [0.4, 0.7, 0.4]),
    // Loading table on the infeed side.
    box("machine", [tableX, 0.92, 0], [tableW, 0.06, tableD]),
    ...legs,
  ];
}

/**
 * A loading dock: a raised plate, a back wall with a roller shutter (slats), a header box and two
 * bumpers. Sources feed from it (+x), sinks receive into it (-x).
 */
function dock(w: number, d: number, source: boolean): Part[] {
  const wallX = source ? -w / 2 + 0.1 : w / 2 - 0.1;
  const inward = source ? 1 : -1;
  const slats = Array.from({ length: 9 }, (_, k) =>
    box("machineShade", [wallX + inward * 0.06, 0.45 + k * 0.22, 0], [0.03, 0.17, d * 0.8]),
  );
  return [
    box("machineShade", [0, 0.14, 0], [w, 0.28, d]),
    box("machine", [0, 0.29, 0], [w - 0.06, 0.03, d - 0.06]),
    box("machine", [wallX, 1.4, d / 2 - 0.08], [0.2, 2.8, 0.16]),
    box("machine", [wallX, 1.4, -d / 2 + 0.08], [0.2, 2.8, 0.16]),
    box("machine", [wallX, 2.62, 0], [0.32, 0.36, d]),
    ...slats,
    box("conveyor", [-wallX * 0.98, 0.2, d / 2 - 0.35], [0.12, 0.3, 0.25]),
    box("conveyor", [-wallX * 0.98, 0.2, -d / 2 + 0.35], [0.12, 0.3, 0.25]),
    ...dockLoad(wallX + inward * 0.72, w, d, source),
  ];
}

const DOCK_DECK = 0.305;
const PALLET_HEIGHT = 0.12;

/**
 * A loaded pallet (1.0 × 1.2 m) by the door, from the mesh pack: two layers of totes for a
 * source, two of cartons for a sink. Nothing on a dock too small to hold it.
 */
function dockLoad(x: number, w: number, d: number, source: boolean): Part[] {
  if (w < 2 || d < 1.3) return [];
  const top = DOCK_DECK + PALLET_HEIGHT;
  const layers = [0, 1];
  const loads = source
    ? layers.flatMap((k) =>
        [-0.3, -0.1, 0.1, 0.3].flatMap((dx) =>
          [-0.45, -0.15, 0.15, 0.45].map((dz) =>
            packed("tote", "machineShade", [x + dx, top + k * 0.145, dz]),
          ),
        ),
      )
    : layers.flatMap((k) =>
        [-0.27, 0.27].map((dz) => packed("carton", "machineShade", [x, top + k * 0.506, dz])),
      );
  return [...packed("pallet", "conveyor", [x, DOCK_DECK, 0]), ...loads.flat()];
}

/** An accumulation table: rollers across the flow between side guides, on legs; top at 0.86 m. */
function rollerTable(w: number, d: number): Part[] {
  const legs = [-1, 1].flatMap((sx) =>
    [-1, 1].map((sz) =>
      box("machineShade", [(sx * w) / 2.15, 0.4, (sz * d) / 2.3], [0.07, 0.8, 0.07]),
    ),
  );
  const pitch = 0.16;
  const rollers = Array.from({ length: Math.max(1, Math.floor((w - 0.1) / pitch)) }, (_, k) =>
    cyl("conveyor", [-w / 2 + 0.1 + k * pitch, 0.81, 0], [0.1, d * 0.9, 0.1], Math.PI / 2),
  );
  return [
    ...legs,
    box("machineShade", [0, 0.79, d * 0.47], [w, 0.12, 0.05]),
    box("machineShade", [0, 0.79, -d * 0.47], [w, 0.12, 0.05]),
    box("machine", [0, 0.92, d * 0.49], [w, 0.1, 0.03]),
    box("machine", [0, 0.92, -d * 0.49], [w, 0.1, 0.03]),
    box("machineShade", [w / 2 - 0.02, 0.95, 0], [0.04, 0.16, d * 0.9]),
    box("machineShade", [0, 0.3, 0], [w * 0.92, 0.04, 0.05]),
    ...rollers,
  ];
}

/** A parked vehicle, facing +z: a low body with a mast at the front; one per fleet vehicle. */
function vehicle(x: number, z: number): Part[] {
  return [
    box("machine", [x, 0.35, z], [0.5, 0.5, 1]),
    box("machineShade", [x, 1, z + 0.45], [0.4, 1.3, 0.08]),
  ];
}

/** A standing operator, 1.75 m: legs, torso, arms, head; one figure per pool unit. */
function operator(x: number, z: number): Part[] {
  return [
    cyl("operator", [x - 0.09, 0.42, z], [0.13, 0.84, 0.13]),
    cyl("operator", [x + 0.09, 0.42, z], [0.13, 0.84, 0.13]),
    box("operator", [x, 1.14, z], [0.4, 0.62, 0.24]),
    cyl("operator", [x - 0.25, 1.1, z], [0.09, 0.6, 0.09]),
    cyl("operator", [x + 0.25, 1.1, z], [0.09, 0.6, 0.09]),
    { shape: "sphere", role: "operator", pos: [x, 1.6, z], scale: [0.24, 0.27, 0.24] },
  ];
}

/** Height of the machine's top, metres: where the state light and the callout sit. */
const HEIGHT: Readonly<Record<Block["kind"], number>> = {
  processor: 1.86,
  source: 2.8,
  tableSource: 2.8,
  sink: 2.8,
  router: 0.75,
  resourcePool: 1.74,
  queue: 0.8,
  storage: 0.8,
  delay: 0.8,
  batch: 0.8,
  split: 0.8,
  transportLink: 0.8,
  conveyor: 0.8,
  transfer: 0.84,
  seize: 0.05,
  release: 0.05,
  gate: 1,
  match: 0.8,
  assemble: 0.8,
  unbatch: 0.8,
  assign: 0.05,
  measureStart: 0.05,
  measureEnd: 0.05,
  fleet: 1.65,
  fleetTransport: 0.05,
  rack: 6,
  pickTour: 0.05,
  crane: 6.3,
  jib: 5.3,
  lift: 6,
  bulkSupply: 1.7,
  tank: TANK_H,
  pipe: PIPE_Y + 0.1,
  valve: PIPE_Y + 0.45,
  blender: 1.8,
  bulkDrain: 0.6,
  filler: 2.25,
  discharger: 0.12,
  railYard: 2.6,
  train: 2,
  railTransport: 0.05,
};

export function machineHeight(block: Block): number {
  return HEIGHT[block.kind];
}

/** Where the state light sits (footprint-local); resource pools have none. */
export function lightPosition(block: Block, w: number, d: number): [number, number, number] | null {
  if (isUnitHolder(block) || onPath(block)) return null;
  return [w * 0.38, machineHeight(block) + 0.66, -d * 0.32];
}

/** The pole under the state light. */
export function lightPole(block: Block, w: number, d: number): Part | null {
  if (isUnitHolder(block) || onPath(block)) return null;
  const h = machineHeight(block) + 0.6;
  return cyl("machineShade", [w * 0.38, h / 2, -d * 0.32], [0.05, h, 0.05]);
}
