import type { EntityLive, EntityPlacement, RunFrame } from "../data/types.ts";
import { timings } from "../lib/timings.ts";

/**
 * The high-rate run stream, outside React. Sources push authoritative frames whenever they
 * arrive; imperative layers (flowchart tokens, floor tokens, the 3D scene) register a draw
 * callback and are called once per animation frame, with entity positions blended between the
 * last two frames so motion stays smooth whatever rate frames arrive at. Drawing only reads:
 * nothing here feeds back into the run, so animation never changes simulation timing.
 */

/** One entity to draw: where it is now, where it was in the previous frame, and how far along. */
export interface Token {
  readonly entity: EntityLive;
  readonly from: EntityPlacement | null;
  readonly k: number;
}

export interface FrameSample {
  readonly frame: RunFrame | null;
  readonly tokens: readonly Token[];
  /** Tokens on each connection, by connection id. */
  readonly onEdge: ReadonlyMap<string, readonly Token[]>;
}

export type Draw = (sample: FrameSample) => void;

/** Longest interval blended over; a resume after a long pause does not crawl. */
const MAX_SPAN_MS = 250;

export function blendFactor(at: {
  prevAt: number;
  currAt: number;
  now: number;
  running: boolean;
}): number {
  if (!at.running) return 1;
  const span = Math.min(MAX_SPAN_MS, at.currAt - at.prevAt);
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (at.now - at.currAt) / span));
}

export function sampleFrames(prev: RunFrame | null, curr: RunFrame | null, k: number): FrameSample {
  if (curr === null) return { frame: null, tokens: [], onEdge: new Map() };
  const before = new Map<number, EntityPlacement>();
  if (prev !== null && k < 1) for (const e of prev.entities) before.set(e.id, e.placement);
  const onEdge = new Map<string, Token[]>();
  const tokens = curr.entities.map((entity) => {
    const token: Token = { entity, from: before.get(entity.id) ?? null, k };
    if (entity.placement.at === "edge") {
      const list = onEdge.get(entity.placement.connection);
      if (list) list.push(token);
      else onEdge.set(entity.placement.connection, [token]);
    }
    return token;
  });
  return { frame: curr, tokens, onEdge };
}

/** Position along the token's current connection, blended when it was on the same one before. */
export function edgeT(token: Token): number {
  const now = token.entity.placement;
  if (now.at !== "edge") return 0;
  const was = token.from;
  if (was?.at === "edge" && was.connection === now.connection && was.t <= now.t)
    return was.t + (now.t - was.t) * token.k;
  return now.t;
}

/**
 * Where to draw a token in a layer's own coordinates: along its connection when it stayed on
 * one, otherwise blended between where the layer places its previous and current placement.
 */
export function placeToken<P>(
  token: Token,
  place: (placement: EntityPlacement) => P,
  mix: (a: P, b: P, k: number) => P,
): P {
  const now = token.entity.placement;
  const was = token.from;
  if (now.at === "edge" && was?.at === "edge" && was.connection === now.connection)
    return place({ ...now, t: edgeT(token) });
  if (now.at === "path" && was?.at === "path" && was.path === now.path && was.t <= now.t)
    return place({ ...now, t: was.t + (now.t - was.t) * token.k });
  if (was === null || token.k >= 1) return place(now);
  return mix(place(was), place(now), token.k);
}

/* ---------------- the bus ---------------- */

let prev: { frame: RunFrame; at: number } | null = null;
let curr: { frame: RunFrame; at: number } | null = null;
let raf = 0;
/** A frame arrived that no draw has shown yet. */
let fresh = false;
const draws = new Set<Draw>();

function factor(now: number): number {
  if (curr === null || prev === null) return 1;
  return blendFactor({
    prevAt: prev.at,
    currAt: curr.at,
    now,
    running: curr.frame.status === "running",
  });
}

/** The sample for `now` (the current time by default), for layers with their own loop. */
export function latestSample(now = performance.now()): FrameSample {
  return sampleFrames(prev?.frame ?? null, curr?.frame ?? null, factor(now));
}

/**
 * Model time to draw at `now`, ms: blended from the previous frame's time to the latest one's
 * like token positions, so motion read from the run's log advances smoothly and never passes
 * the latest frame (whose motion has been read). Null without a run.
 */
export function playheadMs(now = performance.now()): number | null {
  if (curr === null) return null;
  const to = curr.frame.time * 1000;
  if (prev === null) return Math.round(to);
  const from = prev.frame.time * 1000;
  // A seek back is drawn at once.
  if (to < from) return Math.round(to);
  return Math.round(from + (to - from) * factor(now));
}

export function pushFrame(frame: RunFrame | null): void {
  const now = performance.now();
  if (frame === null) {
    prev = curr = null;
  } else if (curr?.frame !== frame) {
    prev = curr;
    curr = { frame, at: now };
    fresh = true;
  }
  schedule();
}

/** Registers an imperative layer, draws it once at once, and returns its unregister. */
export function onDraw(draw: Draw): () => void {
  draws.add(draw);
  draw(latestSample());
  return () => {
    draws.delete(draw);
  };
}

function schedule(): void {
  if (raf === 0 && draws.size > 0 && typeof requestAnimationFrame === "function")
    raf = requestAnimationFrame(tick);
}

function tick(now: number): void {
  raf = 0;
  const sample = latestSample(now);
  for (const d of draws) d(sample);
  // A seek lands as a new frame: once drawn, the scrub that asked for it is on screen.
  if (fresh) timings.end("scrub");
  fresh = false;
  if (factor(now) < 1) schedule();
}

/** `placeToken` mix for points: blends x and y, keeps the rest of the current point. */
export function mixPoint<P extends { x: number; y: number }>(a: P, b: P, k: number): P {
  return { ...b, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}
