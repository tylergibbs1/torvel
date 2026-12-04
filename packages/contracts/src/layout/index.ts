import { z } from "zod";
import { ConnectionId, ObjectId, PathId } from "../ids.ts";
import { Movement } from "../movement.ts";
import {
  checkSpaceMarkup,
  LevelId,
  type NetworkId,
  PATHS_NETWORK,
  pathNetwork,
  SPACE_MARKUP,
} from "./space.ts";

export * from "./belt.ts";
export * from "./items.ts";
export * from "./space.ts";
export * from "./underlay.ts";

const metres = z.number().finite();
const positiveMetres = z.number().finite().positive();

export const Point = z.object({ x: metres, y: metres }).strict();
export type Point = z.infer<typeof Point>;

/** Placement of one object on the floor. x/y are the centre in metres; rotation in degrees. */
export const Placement = z
  .object({
    x: metres,
    y: metres,
    rotation: z.number().finite().min(-360).max(360).default(0),
    /** The level it stands on; absent for the ground floor. */
    level: LevelId.optional(),
    size: z
      .object({ width: positiveMetres, depth: positiveMetres, height: positiveMetres })
      .strict(),
  })
  .strict();
export type Placement = z.infer<typeof Placement>;

/** Schema version 1 only: a polyline drawn for a Move To. Version 2 keeps it as a segment. */
const LayoutPath = z
  .object({ id: PathId, transportLink: ObjectId, points: z.array(Point).min(2) })
  .strict();

const EditorId = z.string().min(1).max(64);

/** A named rectangle on the floor (work cell, zone). x/y are the top-left corner in metres. */
export const FloorArea = z
  .object({
    id: EditorId,
    name: z.string().max(120),
    x: metres,
    y: metres,
    width: positiveMetres,
    depth: positiveMetres,
  })
  .strict();
export type FloorArea = z.infer<typeof FloorArea>;

/** A drawn route between two objects (conveyor, aisle). Endpoints follow the objects. */
export const FloorRoute = z
  .object({
    id: EditorId,
    name: z.string().max(120),
    from: ObjectId,
    to: ObjectId,
    via: z.array(Point),
    /** m/s */
    speed: z.number().finite().positive(),
  })
  .strict();
export type FloorRoute = z.infer<typeof FloorRoute>;

/** Output ports of editor blocks: a router's true and false, a queue's timeout. */
export const EditorPort = z.enum(["out", "outT", "outF", "outTimeout"]);
export type EditorPort = z.infer<typeof EditorPort>;

/**
 * How the editor draws one connection: the output port it leaves from and the
 * floor route it follows. `editorId` keeps the editor's own id when it is not a slug.
 */
export const ConnectionView = z
  .object({
    port: EditorPort.optional(),
    route: EditorId.optional(),
    editorId: EditorId.optional(),
  })
  .strict();
export type ConnectionView = z.infer<typeof ConnectionView>;

/**
 * Presentation the visual editor keeps with the project. The engine never reads it.
 * `embeddedQueues` maps a queue to the processor it is drawn inside (a
 * Service with its own queue); `rateArrivals` lists sources shown as a rate per hour.
 */
export const EditorLayout = z
  .object({
    floor: z.object({ width: positiveMetres, depth: positiveMetres }).strict(),
    /** Process-diagram positions in canvas pixels. */
    diagram: z.record(ObjectId, Point).default({}),
    areas: z.array(FloorArea).default([]),
    routes: z.array(FloorRoute).default([]),
    connections: z.record(ConnectionId, ConnectionView).default({}),
    embeddedQueues: z.record(ObjectId, ObjectId).default({}),
    rateArrivals: z.array(ObjectId).default([]),
  })
  .strict();
export type EditorLayout = z.infer<typeof EditorLayout>;

export const LAYOUT_SCHEMA_VERSION = 2 as const;

const LayoutV2 = z
  .object({
    schemaVersion: z.literal(LAYOUT_SCHEMA_VERSION),
    units: z.literal("m"),
    objects: z.record(ObjectId, Placement).default({}),
    ...SPACE_MARKUP,
    editor: EditorLayout.optional(),
    /** Pedestrian space and road network drawn on this floor (pedestrian.run, traffic.run). */
    movement: Movement.optional(),
  })
  .strict()
  .superRefine(checkSpaceMarkup);

/**
 * Schema version 1 kept Move To paths in `paths`; they become the segments of one network,
 * `paths`, each from a node at its first corner to a node at its last, through the others.
 * Routing builds the same graph from them, so old projects keep their results.
 */
const LayoutV1 = z
  .object({
    schemaVersion: z.literal(1),
    units: z.literal("m"),
    objects: z.record(ObjectId, Placement).default({}),
    paths: z.array(LayoutPath).default([]),
    editor: EditorLayout.optional(),
    movement: Movement.optional(),
  })
  .strict()
  .transform(
    ({ paths, ...rest }): z.input<typeof LayoutV2> => ({
      ...rest,
      schemaVersion: LAYOUT_SCHEMA_VERSION,
      networks:
        paths.length === 0
          ? []
          : [{ id: PATHS_NETWORK as NetworkId, name: "Paths", ...pathNetwork(paths) }],
    }),
  )
  .pipe(LayoutV2);

/** `layout.json`. Version 1 files are read and upgraded; every layout parses to version 2. */
export const Layout = z.discriminatedUnion("schemaVersion", [LayoutV2, LayoutV1]);
export type Layout = z.output<typeof LayoutV2>;
export type LayoutInput = z.input<typeof Layout>;

/** An empty floor. */
export function emptyLayout(): Layout {
  return {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    units: "m",
    objects: {},
    levels: [],
    networks: [],
    walls: [],
    areas: [],
    underlays: [],
    belts: [],
  };
}

export function polylineLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    // sqrt is exactly rounded on every runtime; Math.hypot is not.
    if (a && b) total += Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
  }
  return total;
}
