import {
  type AreaRuleKind,
  Level,
  type LevelId,
  Network,
  SpaceArea,
  type SpaceMarkup,
  Wall,
} from "@torvel/contracts";

/**
 * Space markup edits as pure functions: each returns the next markup or the reason it cannot
 * apply. New items are parsed with their contract schema, so defaults and limits are the
 * server's; the view only forwards gestures.
 */

type Pt = readonly [number, number];

/** The network Layout draws aisles and lifts into. */
export const AISLES = "aisles";
/** Lift speed when one is drawn, m/s; edited in Properties. */
const LIFT_SPEED = 1;
/** Speed cap of a new speed-limit area, m/s. */
const AREA_SPEED = 1;
/** A new level stands this far above the highest one, metres. */
const STOREY = 4;

/** One drawn piece of markup, as the selection names it (`sp:<kind>:<key>`). */
export type SpaceRef =
  | { readonly kind: "wall" | "area"; readonly id: string }
  | { readonly kind: "segment"; readonly network: string; readonly id: string };

export function spaceRefId(ref: SpaceRef): string {
  return ref.kind === "segment"
    ? `sp:segment:${ref.network}/${ref.id}`
    : `sp:${ref.kind}:${ref.id}`;
}

export function parseSpaceRef(id: string): SpaceRef | null {
  const m = /^sp:(wall|area|segment):(.+)$/.exec(id);
  const kind = m?.[1];
  const rest = m?.[2];
  if (!kind || !rest) return null;
  if (kind !== "segment") return { kind: kind === "wall" ? "wall" : "area", id: rest };
  const [network, segment] = rest.split("/");
  return network && segment ? { kind, network, id: segment } : null;
}

export type SpaceProblem = "noLevelAbove" | "tooShort";
export type SpaceEdit =
  | { readonly ok: true; readonly space: SpaceMarkup; readonly select?: SpaceRef }
  | { readonly ok: false; readonly problem: SpaceProblem };

const on = (level: LevelId | null) => (level === null ? {} : { level });
const same = (a: string | undefined, b: LevelId | null) => (a ?? null) === b;
const xy = (p: Pt) => ({ x: p[0], y: p[1] });

/** The first `<stem>_<n>` not in `taken`. */
function fresh(stem: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let n = 1; ; n++) if (!used.has(`${stem}_${n}`)) return `${stem}_${n}`;
}

const segmentIds = (m: SpaceMarkup) => m.networks.flatMap((n) => n.segments.map((s) => s.id));

function aisles(m: SpaceMarkup): Network {
  return m.networks.find((n) => n.id === AISLES) ?? Network.parse({ id: AISLES, name: "Aisles" });
}

function withNetwork(m: SpaceMarkup, n: Network): SpaceMarkup {
  const has = m.networks.some((x) => x.id === n.id);
  return {
    ...m,
    networks: has ? m.networks.map((x) => (x.id === n.id ? n : x)) : [...m.networks, n],
  };
}

/** The node at `p` on `level`, reusing one drawn there (to the millimetre). */
function nodeAt(n: Network, p: Pt, level: LevelId | null): { network: Network; id: string } {
  const near = n.nodes.find(
    (x) => same(x.level, level) && Math.abs(x.x - p[0]) < 1e-3 && Math.abs(x.y - p[1]) < 1e-3,
  );
  if (near) return { network: n, id: near.id };
  const id = fresh(
    "n",
    n.nodes.map((x) => x.id),
  );
  const node = { id, ...xy(p), ...on(level) };
  return { network: Network.parse({ ...n, nodes: [...n.nodes, node] }), id };
}

/** An aisle along `points` on `level`: one path segment, one way when `oneWay`. */
export function addAisle(
  m: SpaceMarkup,
  level: LevelId | null,
  points: readonly Pt[],
  oneWay: boolean,
): SpaceEdit {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 2) return { ok: false, problem: "tooShort" };
  const a = nodeAt(aisles(m), first, level);
  const b = nodeAt(a.network, last, level);
  const id = fresh("aisle", segmentIds(m));
  const segment = {
    id,
    kind: "path",
    from: a.id,
    to: b.id,
    via: points.slice(1, -1).map(xy),
    direction: oneWay ? "forward" : "both",
  };
  const network = Network.parse({ ...b.network, segments: [...b.network.segments, segment] });
  return {
    ok: true,
    space: withNetwork(m, network),
    select: { kind: "segment", network: AISLES, id },
  };
}

/** The level standing next above `level`, if any. */
export function levelAbove(m: SpaceMarkup, level: LevelId | null): Level | null {
  const here = level === null ? 0 : (m.levels.find((l) => l.id === level)?.elevation ?? 0);
  const above = m.levels.filter((l) => l.elevation > here);
  return above.reduce<Level | null>(
    (low, l) => (!low || l.elevation < low.elevation ? l : low),
    null,
  );
}

/** A lift at `at` from `level` up to the next level. */
export function addLift(m: SpaceMarkup, level: LevelId | null, at: Pt): SpaceEdit {
  const up = levelAbove(m, level);
  if (!up) return { ok: false, problem: "noLevelAbove" };
  const a = nodeAt(aisles(m), at, level);
  const b = nodeAt(a.network, at, up.id);
  const id = fresh("lift", segmentIds(m));
  const lift = {
    id,
    kind: "lift",
    from: a.id,
    to: b.id,
    speed: { value: LIFT_SPEED, unit: "m/s" },
  };
  const network = Network.parse({ ...b.network, segments: [...b.network.segments, lift] });
  return {
    ok: true,
    space: withNetwork(m, network),
    select: { kind: "segment", network: AISLES, id },
  };
}

export function addWall(m: SpaceMarkup, level: LevelId | null, points: readonly Pt[]): SpaceEdit {
  if (points.length < 2) return { ok: false, problem: "tooShort" };
  const id = fresh(
    "wall",
    m.walls.map((w) => w.id),
  );
  const wall = Wall.parse({ id, ...on(level), points: points.map(xy) });
  return { ok: true, space: { ...m, walls: [...m.walls, wall] }, select: { kind: "wall", id } };
}

export function addArea(
  m: SpaceMarkup,
  level: LevelId | null,
  rule: AreaRuleKind,
  polygon: readonly Pt[],
  name: string,
): SpaceEdit {
  const id = fresh(
    rule === "noGo" ? "no_go" : rule === "speedLimit" ? "speed_limit" : rule,
    m.areas.map((a) => a.id),
  );
  const area = SpaceArea.parse({
    id,
    name,
    ...on(level),
    polygon: polygon.map(xy),
    rule:
      rule === "speedLimit"
        ? { kind: rule, speed: { value: AREA_SPEED, unit: "m/s" } }
        : { kind: rule },
  });
  return { ok: true, space: { ...m, areas: [...m.areas, area] }, select: { kind: "area", id } };
}

/** A new level one storey above the highest; returns it with the markup. */
export function addLevel(
  m: SpaceMarkup,
  name: (n: number) => string,
): { space: SpaceMarkup; level: Level } {
  const id = fresh(
    "level",
    m.levels.map((l) => l.id),
  );
  const top = Math.max(0, ...m.levels.map((l) => l.elevation));
  const level = Level.parse({ id, name: name(m.levels.length + 1), elevation: top + STOREY });
  return { space: { ...m, levels: [...m.levels, level] }, level };
}

/** Removes the pieces `refs` names; nodes no segment uses any more go with them. */
export function removeSpace(m: SpaceMarkup, refs: readonly SpaceRef[]): SpaceMarkup {
  if (refs.length === 0) return m;
  const gone = new Set(refs.map(spaceRefId));
  const networks = m.networks.map((n) => {
    const segments = n.segments.filter(
      (s) => !gone.has(spaceRefId({ kind: "segment", network: n.id, id: s.id })),
    );
    if (segments.length === n.segments.length) return n;
    const used = new Set(segments.flatMap((s) => [s.from, s.to]));
    return { ...n, segments, nodes: n.nodes.filter((x) => used.has(x.id)) };
  });
  return {
    ...m,
    networks,
    walls: m.walls.filter((w) => !gone.has(spaceRefId({ kind: "wall", id: w.id }))),
    areas: m.areas.filter((a) => !gone.has(spaceRefId({ kind: "area", id: a.id }))),
  };
}
