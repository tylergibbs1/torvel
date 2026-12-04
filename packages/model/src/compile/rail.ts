import {
  METRES_PER_LENGTH_UNIT,
  METRES_PER_SECOND_PER_SPEED_UNIT,
  type ObjectOfKind,
  type TrainStep,
} from "@torvel/contracts";
import type { EngineTrainStep } from "@torvel/engine";
import { trackMetres, yardIndex } from "../rail/yard.ts";
import { durationTicks } from "../ticks.ts";
import { type CompileContext, type FamilyFlowObject, must, type NodeCompilers } from "./context.ts";

// Compiles the rail family (packages/contracts/src/objects/rail.ts) to engine nodes.

type Yard = ObjectOfKind<"railYard">;

function yardOf(cx: CompileContext, id: string): Yard {
  const y = cx.model.objects.find((o) => o.id === id);
  return must(y?.kind === "railYard" ? y : null, `rail yard ${id}`);
}

function trackIn(y: Yard, id: string): number {
  const i = y.tracks.findIndex((t) => t.id === id);
  return must(i < 0 ? null : i, `${y.id} track ${id}`);
}

const metres = (l: { value: number; unit: "m" | "mm" }) => l.value * METRES_PER_LENGTH_UNIT[l.unit];

function step(s: TrainStep, y: Yard, cx: CompileContext, what: string): EngineTrainStep {
  switch (s.kind) {
    case "move":
    case "couple":
      return { kind: s.kind, track: trackIn(y, s.track) };
    case "load":
      return { kind: "load", transport: cx.node(s.transport), untilFull: s.until === "full" };
    case "unload":
      return { kind: "unload", transport: cx.node(s.transport) };
    case "wait":
      return { kind: "wait", ticks: must(durationTicks(s.time), `${what}.time`) };
    case "decouple":
      return { kind: "decouple", cars: s.cars, front: s.side === "front" };
  }
}

export const RAIL_COMPILERS: NodeCompilers<FamilyFlowObject<"rail">> = {
  railYard: (o) => {
    const ix = yardIndex(o);
    const node = (id: string) => must(ix.nodes.get(id), `${o.id} node ${id}`);
    const track = (id: string) => must(ix.tracks.get(id), `${o.id} track ${id}`);
    return {
      kind: "railYard",
      id: o.id,
      net: {
        nodes: o.nodes.map((n) => n.id),
        tracks: o.tracks.map((t) => ({
          id: t.id,
          a: node(t.from),
          b: node(t.to),
          metres: trackMetres(t, ix.nodeById),
        })),
        switches: o.switches.map((s) => ({
          node: node(s.node),
          toe: track(s.toe),
          normal: track(s.normal),
          reverse: track(s.reverse),
          throwTicks: must(durationTicks(s.throwTime), `${o.id} switch ${s.node}`),
          reverseAtStart: s.position === "reverse",
        })),
      },
    };
  },
  train: (o, cx) => {
    const y = yardOf(cx, o.yard);
    const start = trackIn(y, o.start.track);
    const l = o.locomotive;
    return {
      kind: "train",
      id: o.id,
      yard: cx.node(o.yard),
      kinematics: {
        speed: l.speed.value * METRES_PER_SECOND_PER_SPEED_UNIT[l.speed.unit],
        acceleration: l.acceleration.value,
        deceleration: l.deceleration.value,
      },
      locoMetres: metres(l.length),
      cars: o.cars.flatMap((g) =>
        Array.from({ length: g.count }, () => ({ metres: metres(g.length), capacity: g.capacity })),
      ),
      start: { track: start, atB: y.tracks[start]?.to === o.start.facing },
      itinerary: o.itinerary.map((s, i) => step(s, y, cx, `${o.id}.itinerary[${i}]`)),
      repeat: o.repeat,
    };
  },
  railTransport: (o, cx) => {
    const y = yardOf(cx, o.yard);
    return {
      kind: "railTransport",
      id: o.id,
      next: cx.next(o),
      yard: cx.node(o.yard),
      loadTrack: trackIn(y, o.loadTrack),
      unloadTrack: trackIn(y, o.unloadTrack),
      capacity: cx.cap(o.capacity),
      loadTime: o.loadTime ? cx.dist(o.loadTime, `${o.id}.loadTime`) : null,
      unloadTime: o.unloadTime ? cx.dist(o.unloadTime, `${o.id}.unloadTime`) : null,
    };
  },
};
