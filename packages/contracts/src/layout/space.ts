import { z } from "zod";
import { ObjectId, PathId } from "../ids.ts";
import { Speed } from "../units.ts";
import { Belt } from "./belt.ts";

// Space markup on the floor: levels, networks, walls, semantic areas and floor-plan underlays.
// Rules for how movers use them are in docs/simulation-semantics.md ("Space markup").

const metres = z.number().finite().min(-100_000).max(100_000);

export const SpacePoint = z.object({ x: metres, y: metres }).strict();
type SpacePoint = z.infer<typeof SpacePoint>;

const slug = (what: string, max = 64) =>
  z
    .string()
    .regex(
      new RegExp(`^[a-z][a-z0-9_]{0,${max - 1}}$`),
      `${what} must be a lowercase slug: a letter, then letters, digits or "_"`,
    );

/** The ground floor has no entry in `levels`; leaving `level` out means the ground floor. */
export const GROUND_LEVEL = "ground";

export const LevelId = slug("Level id")
  .refine((id) => id !== GROUND_LEVEL, {
    message: 'Leave `level` out for the ground floor; "ground" is not a level id',
  })
  .brand<"LevelId">();
export type LevelId = z.infer<typeof LevelId>;

/** A floor above or below the ground floor (elevation 0 m). */
export const Level = z
  .object({
    id: LevelId,
    name: z.string().min(1).max(120),
    /** Height of this floor above the ground floor, metres (negative below it). */
    elevation: metres,
  })
  .strict();
export type Level = z.infer<typeof Level>;

const OnLevel = { level: LevelId.optional() };

export const NetworkId = slug("Network id").brand<"NetworkId">();
export type NetworkId = z.infer<typeof NetworkId>;

/** Node ids are unique within their network; migrated paths add "_a" and "_b" to a path id. */
const NodeId = slug("Node id", 72).brand<"NodeId">();
export type NodeId = z.infer<typeof NodeId>;

const NetworkNode = z.object({ id: NodeId, x: metres, y: metres, ...OnLevel }).strict();
export type NetworkNode = z.infer<typeof NetworkNode>;

/** `both`: walk either way; `forward`: only from `from` to `to`. */
const Direction = z.enum(["both", "forward"]).default("both");

/**
 * A segment joins two nodes of its network. A `path` runs along its corners (`via`) at the
 * mover's speed, capped by `speedLimit`; when its nodes are on different levels it is a ramp.
 * A `lift` carries movers between its nodes' levels at its own speed. Segment ids are unique
 * across the layout: a Move To names the one it follows (`travel.path`).
 */
export const Segment = z.discriminatedUnion("kind", [
  z
    .object({
      id: PathId,
      kind: z.literal("path"),
      from: NodeId,
      to: NodeId,
      via: z.array(SpacePoint).max(1024).default([]),
      direction: Direction,
      speedLimit: Speed.optional(),
      /** The Move To this segment is drawn for, if any. */
      transportLink: ObjectId.optional(),
    })
    .strict(),
  z
    .object({
      id: PathId,
      kind: z.literal("lift"),
      from: NodeId,
      to: NodeId,
      direction: Direction,
      speed: Speed,
    })
    .strict(),
]);
export type Segment = z.infer<typeof Segment>;

export const Network = z
  .object({
    id: NetworkId,
    name: z.string().max(120),
    nodes: z.array(NetworkNode).max(10_000).default([]),
    segments: z.array(Segment).max(10_000).default([]),
  })
  .strict();
export type Network = z.infer<typeof Network>;

const WallId = slug("Wall id").brand<"WallId">();

/** A wall: a polyline of `thickness` metres that movers do not cross. */
export const Wall = z
  .object({
    id: WallId,
    ...OnLevel,
    points: z.array(SpacePoint).min(2).max(1024),
    thickness: z.number().finite().positive().max(10).default(0.2),
    height: z.number().finite().positive().max(100).default(3),
  })
  .strict();
export type Wall = z.infer<typeof Wall>;

const AreaId = slug("Area id").brand<"AreaId">();

/**
 * What an area means to movers: `noGo` closes it to every route; `speedLimit` caps the speed
 * on network edges whose middle lies inside; `service` and `parking` mark where vehicles are
 * serviced or wait; a `zone` holds one vehicle at a time of each fleet under zone control.
 */
const AreaRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("noGo") }).strict(),
  z.object({ kind: z.literal("speedLimit"), speed: Speed }).strict(),
  z.object({ kind: z.literal("service") }).strict(),
  z.object({ kind: z.literal("parking") }).strict(),
  z.object({ kind: z.literal("zone") }).strict(),
]);
export type AreaRule = z.infer<typeof AreaRule>;
export type AreaRuleKind = AreaRule["kind"];

export const SpaceArea = z
  .object({
    id: AreaId,
    name: z.string().max(120),
    ...OnLevel,
    polygon: z.array(SpacePoint).min(3).max(256),
    rule: AreaRule,
  })
  .strict();
export type SpaceArea = z.infer<typeof SpaceArea>;

/** A file in the project's `assets/` folder that can be drawn under a floor. */
export const UnderlayAsset = z
  .string()
  .max(512)
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}){0,7}$/,
    "Asset paths are relative to assets/, use '/' separators and no segment starts with '.'",
  )
  .regex(/\.(png|jpe?g|webp|pdf)$/i, "An underlay is a PNG, JPEG or WebP image or a PDF");

/**
 * A floor plan drawn under one level: an image, or one page of a PDF, from `assets/`. Its
 * top-left corner lies at (x, y) and one image pixel (one PDF point) is `metresPerUnit` metres.
 */
export const Underlay = z
  .object({
    ...OnLevel,
    asset: UnderlayAsset,
    /** The PDF page, from 1; absent for an image. */
    page: z.number().int().min(1).max(10_000).optional(),
    x: metres,
    y: metres,
    metresPerUnit: z.number().finite().positive().max(1000),
    opacity: z.number().min(0).max(1).default(0.5),
  })
  .strict()
  .refine((u) => (u.page !== undefined) === /\.pdf$/i.test(u.asset), {
    message: "A PDF underlay names its page; an image has none",
    path: ["page"],
  });
export type Underlay = z.infer<typeof Underlay>;

/** The space markup fields of a layout. */
export const SPACE_MARKUP = {
  levels: z.array(Level).max(64).default([]),
  networks: z.array(Network).max(256).default([]),
  walls: z.array(Wall).max(10_000).default([]),
  areas: z.array(SpaceArea).max(10_000).default([]),
  underlays: z.array(Underlay).max(65).default([]),
  belts: z.array(Belt).max(10_000).default([]),
};

export interface SpaceMarkup {
  readonly levels: readonly Level[];
  readonly networks: readonly Network[];
  readonly walls: readonly Wall[];
  readonly areas: readonly SpaceArea[];
  readonly underlays: readonly Underlay[];
  readonly belts: readonly Belt[];
}

/** Every broken reference or duplicate id in the markup, as zod issues. */
export function checkSpaceMarkup(m: SpaceMarkup, ctx: z.RefinementCtx): void {
  const levels = new Set<string>();
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: "custom", path, message });
  m.levels.forEach((l, i) => {
    if (levels.has(l.id)) issue(["levels", i, "id"], `Level "${l.id}" is listed twice`);
    levels.add(l.id);
  });
  const known = (level: string | undefined, path: (string | number)[]) => {
    if (level !== undefined && !levels.has(level))
      issue(path, `No level "${level}" in layout.levels`);
  };
  const unique = <T extends { id: string }>(items: readonly T[], what: string, at: string) => {
    const seen = new Set<string>();
    items.forEach((x, i) => {
      if (seen.has(x.id)) issue([at, i, "id"], `${what} "${x.id}" is listed twice`);
      seen.add(x.id);
    });
  };
  unique(m.networks, "Network", "networks");
  unique(m.walls, "Wall", "walls");
  unique(m.areas, "Area", "areas");
  unique(m.belts, "Belt", "belts");
  const segments = new Set<string>();
  m.networks.forEach((n, ni) => {
    const nodes = new Map<string, NetworkNode>();
    n.nodes.forEach((node, i) => {
      if (nodes.has(node.id))
        issue(["networks", ni, "nodes", i, "id"], `Node "${node.id}" is listed twice`);
      nodes.set(node.id, node);
      known(node.level, ["networks", ni, "nodes", i, "level"]);
    });
    n.segments.forEach((s, i) => {
      const at = ["networks", ni, "segments", i];
      if (segments.has(s.id)) issue([...at, "id"], `Segment "${s.id}" is used twice`);
      segments.add(s.id);
      const from = nodes.get(s.from);
      const to = nodes.get(s.to);
      if (!from) issue([...at, "from"], `No node "${s.from}" in network "${n.id}"`);
      if (!to) issue([...at, "to"], `No node "${s.to}" in network "${n.id}"`);
      if (s.from === s.to) issue([...at, "to"], "A segment joins two different nodes");
      if (s.kind === "lift" && from && to && (from.level ?? null) === (to.level ?? null))
        issue([...at, "to"], "A lift joins nodes on two different levels");
    });
  });
  m.walls.forEach((w, i) => {
    known(w.level, ["walls", i, "level"]);
  });
  m.areas.forEach((a, i) => {
    known(a.level, ["areas", i, "level"]);
  });
  m.belts.forEach((b, i) => {
    known(b.level, ["belts", i, "level"]);
  });
  const floors = new Set<string>();
  m.underlays.forEach((u, i) => {
    const level = u.level ?? GROUND_LEVEL;
    if (floors.has(level)) issue(["underlays", i, "level"], "One underlay per level");
    floors.add(level);
    known(u.level, ["underlays", i, "level"]);
  });
}

/** The corners a segment runs through, from its `from` node to its `to` node. */
export function segmentCorners(
  network: Pick<Network, "nodes">,
  segment: Segment,
): SpacePoint[] | null {
  const from = network.nodes.find((n) => n.id === segment.from);
  const to = network.nodes.find((n) => n.id === segment.to);
  if (!from || !to) return null;
  const via = segment.kind === "path" ? segment.via : [];
  return [{ x: from.x, y: from.y }, ...via.map((p) => ({ x: p.x, y: p.y })), { x: to.x, y: to.y }];
}

/** A segment drawn for a Move To, as the corners it runs through. */
export interface BoundPath {
  readonly id: PathId;
  readonly transportLink: ObjectId;
  readonly points: readonly SpacePoint[];
}

/** The segments drawn for Move To objects, in drawing order. */
export function boundPaths(m: Pick<SpaceMarkup, "networks">): BoundPath[] {
  return m.networks.flatMap((n) =>
    n.segments.flatMap((s) => {
      if (s.kind !== "path" || s.transportLink === undefined) return [];
      const points = segmentCorners(n, s);
      return points ? [{ id: s.id, transportLink: s.transportLink, points }] : [];
    }),
  );
}

/** The network a layout keeps Move To paths in when no other network holds them. */
export const PATHS_NETWORK = "paths";

/**
 * Networks with the paths drawn for Move To objects replaced by `paths`: a path already in a
 * network is redrawn there (its own end nodes move), a new one goes into the `paths` network,
 * and a bound segment not in `paths` is removed with its end nodes.
 */
export function withBoundPaths(
  networks: readonly Network[],
  paths: readonly BoundPath[],
): Network[] {
  const wanted = new Map(paths.map((p) => [p.id as string, p]));
  const placed = new Set<string>();
  const out = networks.map((n) => {
    const drop = new Set<string>();
    const moved = new Map<string, SpacePoint>();
    const segments = n.segments.flatMap((s): Segment[] => {
      if (s.kind !== "path" || s.transportLink === undefined) return [s];
      const p = wanted.get(s.id);
      if (!p) {
        drop.add(s.from).add(s.to);
        return [];
      }
      placed.add(s.id);
      const first = p.points[0] as SpacePoint;
      const last = p.points[p.points.length - 1] as SpacePoint;
      moved.set(s.from, first).set(s.to, last);
      return [{ ...s, transportLink: p.transportLink, via: p.points.slice(1, -1).map(copy) }];
    });
    const used = new Set(segments.flatMap((s) => [s.from as string, s.to as string]));
    const nodes = n.nodes.flatMap((node) => {
      if (drop.has(node.id) && !used.has(node.id)) return [];
      const to = moved.get(node.id);
      return [to ? { ...node, x: to.x, y: to.y } : node];
    });
    return { ...n, nodes, segments };
  });
  const fresh = paths.filter((p) => !placed.has(p.id));
  if (fresh.length === 0) return out;
  const at = out.findIndex((n) => n.id === PATHS_NETWORK);
  const base: Network =
    at < 0
      ? { id: PATHS_NETWORK as NetworkId, name: "Paths", nodes: [], segments: [] }
      : (out[at] as Network);
  const extra = pathNetwork(fresh);
  const merged = {
    ...base,
    nodes: [...base.nodes, ...extra.nodes],
    segments: [...base.segments, ...extra.segments],
  };
  return at < 0 ? [...out, merged] : out.map((n, i) => (i === at ? merged : n));
}

const copy = (p: SpacePoint): SpacePoint => ({ x: p.x, y: p.y });

/** Paths drawn for Move To objects as one network: two end nodes and one segment each. */
export function pathNetwork(paths: readonly BoundPath[]): Pick<Network, "nodes" | "segments"> {
  return {
    nodes: paths.flatMap((p) => {
      const first = p.points[0] as SpacePoint;
      const last = p.points[p.points.length - 1] as SpacePoint;
      return [
        { id: `${p.id}_a` as NodeId, ...copy(first) },
        { id: `${p.id}_b` as NodeId, ...copy(last) },
      ];
    }),
    segments: paths.map((p) => ({
      id: p.id,
      kind: "path" as const,
      from: `${p.id}_a` as NodeId,
      to: `${p.id}_b` as NodeId,
      via: p.points.slice(1, -1).map(copy),
      direction: "both" as const,
      transportLink: p.transportLink,
    })),
  };
}
